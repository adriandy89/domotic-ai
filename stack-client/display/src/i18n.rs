//! UI texts in en/es/fr (`locales/*.json`, embedded in the binary). A key
//! missing in a language falls back to English, then to the key itself.

use std::collections::HashMap;

const EN: &str = include_str!("../locales/en.json");
const ES: &str = include_str!("../locales/es.json");
const FR: &str = include_str!("../locales/fr.json");

pub struct I18n {
    texts: HashMap<String, String>,
    english: HashMap<String, String>,
}

fn parse(json: &str) -> HashMap<String, String> {
    serde_json::from_str(json).expect("embedded locale is valid JSON")
}

impl I18n {
    /// `en`, `es` or `fr`; anything else is English.
    pub fn new(lang: &str) -> Self {
        let json = match lang {
            "es" => ES,
            "fr" => FR,
            _ => EN,
        };
        Self {
            texts: parse(json),
            english: parse(EN),
        }
    }

    pub fn t<'a>(&'a self, key: &'a str) -> &'a str {
        self.texts
            .get(key)
            .or_else(|| self.english.get(key))
            .map_or(key, String::as_str)
    }

    /// `t` with `{name}` placeholders filled.
    pub fn tf(&self, key: &str, args: &[(&str, &str)]) -> String {
        let mut s = self.t(key).to_string();
        for (k, v) in args {
            s = s.replace(&format!("{{{k}}}"), v);
        }
        s
    }

    /// A reading's or control's label: a known one, else the property
    /// with its underscores as spaces (`soil_moisture` → `Soil moisture`).
    pub fn label(&self, prefix: &str, property: &str) -> String {
        let key = format!("{prefix}.{property}");
        match self.texts.get(&key).or_else(|| self.english.get(&key)) {
            Some(text) => text.clone(),
            None => humanize(property),
        }
    }

    /// A device's text value in words: a known one (`low` → "Bajo"), a
    /// number as it is, else the value made readable (`ringtone 1` →
    /// "Ringtone 1"). As the web's `enumLabel`.
    pub fn value(&self, v: &str) -> String {
        if v.trim().parse::<f64>().is_ok() {
            return v.to_string();
        }
        let key = format!("value.{}", v.trim().to_lowercase().replace(' ', "_"));
        match self.texts.get(&key).or_else(|| self.english.get(&key)) {
            Some(text) => text.clone(),
            None => humanize(v),
        }
    }

    /// What a command refusal says.
    pub fn error(&self, code: &str) -> String {
        let key = format!("error.{code}");
        match self.texts.get(&key).or_else(|| self.english.get(&key)) {
            Some(text) => text.clone(),
            None => self.t("error.UNKNOWN").to_string(),
        }
    }
}

/// `soil_moisture` → "Soil moisture".
fn humanize(s: &str) -> String {
    let words = s.replace('_', " ");
    let mut c = words.chars();
    c.next()
        .map(|f| f.to_uppercase().collect::<String>() + c.as_str())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn every_language_has_the_same_keys() {
        let keys = |j| parse(j).into_keys().collect::<BTreeSet<_>>();
        assert_eq!(keys(EN), keys(ES));
        assert_eq!(keys(EN), keys(FR));
    }

    #[test]
    fn lookups_fall_back() {
        let es = I18n::new("es");
        assert_eq!(es.t("tab.plan"), "Plano");
        assert_eq!(es.t("no.such.key"), "no.such.key");
        assert_eq!(I18n::new("de").t("tab.plan"), "Plan");
        assert_eq!(
            es.tf("confirm.body", &[("action", "Abrir"), ("name", "Puerta")]),
            "Abrir: Puerta"
        );
        assert_eq!(es.label("reading", "temperature"), "Temperatura");
        assert_eq!(es.label("reading", "soil_moisture"), "Soil moisture");
        assert_eq!(
            es.error("FORBIDDEN_CRITICAL"),
            "Esta pantalla no puede manejar cerraduras ni alarmas"
        );
        assert_eq!(es.error("SOMETHING_NEW"), "No se ha podido enviar");
    }

    #[test]
    fn values_in_words_numbers_as_they_are_the_unknown_readable() {
        let es = I18n::new("es");
        assert_eq!(es.value("low"), "Bajo");
        assert_eq!(es.value("HIGH"), "Alto");
        assert_eq!(es.value("pir_and_radar"), "Sensor de movimiento y radar");
        assert_eq!(es.value("small"), "Movimiento leve");
        assert_eq!(es.value("30"), "30");
        assert_eq!(es.value("ringtone 1"), "Ringtone 1");
        assert_eq!(es.value("something_new"), "Something new");
        assert_eq!(I18n::new("fr").value("medium"), "Moyen");
    }
}
