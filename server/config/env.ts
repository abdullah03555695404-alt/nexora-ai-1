import dotenv from 'dotenv';

dotenv.config();

export interface AppEnv {
  port: number;
  isProduction: boolean;
  geminiApiKey: string;
  adminPasscode: string;
  sessionSecret: string;
  openRouterApiKey: string;
  groqApiKey: string;
  openAiApiKey: string;
  anthropicApiKey: string;
  ollamaBaseUrl: string;
  enablePaidGeminiMedia: boolean;
  removeBgApiKey: string;
  runwayApiKey: string;
  replicateApiToken: string;
  imageApiUrl: string;
  imageApiKey: string;
  imageModel: string;
  videoCreateUrl: string;
  videoStatusUrlTemplate: string;
  videoApiKey: string;
  googleClientId: string;
  googleRedirectUri: string;
}

export const env: AppEnv = {
  port: Number(process.env.PORT || 3000),
  isProduction: process.env.NODE_ENV === 'production',
  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
  adminPasscode: (process.env.ADMIN_PASSCODE || '').trim(),
  sessionSecret: (process.env.SESSION_SECRET || '').trim(),
  openRouterApiKey: (process.env.OPENROUTER_API_KEY || '').trim(),
  groqApiKey: (process.env.GROQ_API_KEY || '').trim(),
  openAiApiKey: (process.env.OPENAI_API_KEY || '').trim(),
  anthropicApiKey: (process.env.ANTHROPIC_API_KEY || '').trim(),
  ollamaBaseUrl: (process.env.OLLAMA_BASE_URL || '').trim(),
  enablePaidGeminiMedia: process.env.ENABLE_PAID_GEMINI_MEDIA === 'true',
  removeBgApiKey: (process.env.REMOVEBG_API_KEY || '').trim(),
  runwayApiKey: (process.env.RUNWAY_API_KEY || '').trim(),
  replicateApiToken: (process.env.REPLICATE_API_TOKEN || '').trim(),
  imageApiUrl: (process.env.IMAGE_API_URL || '').trim(),
  imageApiKey: (process.env.IMAGE_API_KEY || '').trim(),
  imageModel: (process.env.IMAGE_MODEL || 'gpt-image-1').trim(),
  videoCreateUrl: (process.env.VIDEO_CREATE_URL || '').trim(),
  videoStatusUrlTemplate: (process.env.VIDEO_STATUS_URL_TEMPLATE || '').trim(),
  videoApiKey: (process.env.VIDEO_API_KEY || '').trim(),
  googleClientId: (process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || '').trim(),
  googleRedirectUri: (process.env.GOOGLE_REDIRECT_URI || '').trim(),
};
