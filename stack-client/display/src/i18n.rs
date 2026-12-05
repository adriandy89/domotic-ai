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
            None => {
                let words = property.replace('_', " ");
                let mut c = words.chars();
                c.next()
                    .map(|f| f.to_uppercase().collect::<String>() + c.as_str())
                    .unwrap_or_default()
            }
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
}
