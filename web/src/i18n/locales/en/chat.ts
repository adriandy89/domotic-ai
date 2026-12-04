// Floating AI assistant (components/ai/AIChatbox.tsx). Canonical (English).
export const chat = {
  subtitle: 'Smart assistant',
  greeting: "Hi! I'm your assistant.",
  greetingHint: 'Ask me about your smart home.',
  placeholder: 'Type a message...',
  listening: 'Listening...',
  holdToSpeak: 'Hold to speak',
  recording: 'Recording...',
  send: 'Send message',
  options: 'Chat options',
  speechLanguage: 'Speech language',
  speechAuto: 'Automatic (browser)',
  clear: 'Clear chat',
  open: 'Open chat',
  close: 'Close chat',
  error: 'Sorry, there was an error processing your message. Please try again.',
  dailyLimit:
    'You have used all of today’s AI messages. You can write again after 00:00 UTC.',
  tooFast: 'You are sending messages too fast. Wait a moment and try again.',
};

export type ChatNS = typeof chat;
