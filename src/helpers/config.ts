import * as p from '@clack/prompts';
import type { TiktokenModel } from '@dqbd/tiktoken';
import fs from 'fs/promises';
import ini from 'ini';
import { red } from 'kolorist';
import { Model } from 'openai';
import os from 'os';
import path from 'path';
import { getModels } from './completion';
import { commandName } from './constants';
import { KnownError, handleCliError } from './error';
import i18n from './i18n';

const { hasOwnProperty } = Object.prototype;
export const hasOwn = (object: unknown, key: PropertyKey) =>
  hasOwnProperty.call(object, key);

const languagesOptions = Object.entries(i18n.languages).map(([key, value]) => ({
  value: key,
  label: value,
}));

const parseAssert = (name: string, condition: any, message: string) => {
  if (!condition) {
    throw new KnownError(
      `${i18n.t('Invalid config property')} ${name}: ${message}`
    );
  }
};

const configParsers = {
  OPENAI_KEY(key?: string) {
    if (!key) {
      throw new KnownError(
        `Please set your OpenAI API key via \`${commandName} config set OPENAI_KEY=<your token>\`` // TODO: i18n
      );
    }

    return key;
  },
  MODEL(model?: string) {
    if (!model || model.length === 0) {
      return 'gpt-4o-mini';
    }

    return model as TiktokenModel;
  },
  SILENT_MODE(mode?: string) {
    return String(mode).toLowerCase() === 'true';
  },
  OPENAI_API_ENDPOINT(apiEndpoint?: string) {
    return apiEndpoint || 'https://api.openai.com/v1';
  },
  LANGUAGE(language?: string) {
    return language || 'en';
  },
} as const;

type ConfigKeys = keyof typeof configParsers;

type RawConfig = {
  [key in ConfigKeys]?: string;
};

type ValidConfig = {
  [Key in ConfigKeys]: ReturnType<(typeof configParsers)[Key]>;
};

const configPath = path.join(os.homedir(), '.ai-shell');

const fileExists = (filePath: string) =>
  fs.lstat(filePath).then(
    () => true,
    () => false
  );

const readConfigFile = async (): Promise<RawConfig> => {
  const configExists = await fileExists(configPath);
  if (!configExists) {
    return Object.create(null);
  }

  const configString = await fs.readFile(configPath, 'utf8');
  return ini.parse(configString);
};

export const getConfig = async (
  cliConfig?: RawConfig
): Promise<ValidConfig> => {
  const config = await readConfigFile();
  const parsedConfig: Record<string, unknown> = {};

  for (const key of Object.keys(configParsers) as ConfigKeys[]) {
    const parser = configParsers[key];
    const value = cliConfig?.[key] ?? config[key];
    parsedConfig[key] = parser(value);
  }

  return parsedConfig as ValidConfig;
};

export const setConfigs = async (keyValues: [key: string, value: string][]) => {
  const config = await readConfigFile();

  for (const [key, value] of keyValues) {
    if (!hasOwn(configParsers, key)) {
      throw new KnownError(`${i18n.t('Invalid config property')}: ${key}`);
    }

    const parsed = configParsers[key as ConfigKeys](value);
    config[key as ConfigKeys] = parsed as any;
  }

  await fs.writeFile(configPath, ini.stringify(config), 'utf8');
};

export const showConfigUI = async () => {
  try {
    const config = await readConfigFile();

    const choice = (await p.select({
      message: i18n.t('Set config') + ':',
      options: [
        {
          label: i18n.t('LLM Provider & Model'),
          value: 'PROVIDER_SETUP',
          hint: config.MODEL ? config.MODEL : i18n.t('(not set)'),
        },
        {
          label: i18n.t('Silent Mode'),
          value: 'SILENT_MODE',
          hint: config.SILENT_MODE !== undefined
            ? config.SILENT_MODE.toString()
            : i18n.t('(not set)'),
        },
        {
          label: i18n.t('Language'),
          value: 'LANGUAGE',
          hint: config.LANGUAGE
            ? config.LANGUAGE
            : i18n.t('(not set)'),
        },
        {
          label: i18n.t('Cancel'),
          value: 'cancel',
          hint: i18n.t('Exit the program'),
        },
      ],
    })) as ConfigKeys | 'PROVIDER_SETUP' | 'cancel' | symbol;

    if (p.isCancel(choice)) return;

    if (choice === 'PROVIDER_SETUP') {
      const preset = await p.select({
        message: i18n.t('Select your LLM Provider'),
        options: [
          { label: 'OpenAI', value: 'openai' },
          { label: 'Groq', value: 'groq' },
          { label: 'Gemini', value: 'gemini' },
          { label: 'Claude (via proxy)', value: 'claude' },
          { label: 'Ollama (Local)', value: 'ollama' },
          { label: 'Custom / Other', value: 'custom' },
        ],
      });
      if (p.isCancel(preset)) return;
      
      let endpoint = '';
      let key = '';
      let model = '';

      if (preset === 'openai') {
        endpoint = 'https://api.openai.com/v1';
        const pKey = await p.text({ message: i18n.t('Enter your OpenAI API Key') });
        if (p.isCancel(pKey)) return;
        key = pKey as string;
      } else if (preset === 'groq') {
        endpoint = 'https://api.groq.com/openai/v1';
        const pKey = await p.text({ message: i18n.t('Enter your Groq API Key') });
        if (p.isCancel(pKey)) return;
        key = pKey as string;
      } else if (preset === 'gemini') {
        endpoint = 'https://generativelanguage.googleapis.com/v1beta/openai/';
        const pKey = await p.text({ message: i18n.t('Enter your Gemini API Key') });
        if (p.isCancel(pKey)) return;
        key = pKey as string;
      } else if (preset === 'claude') {
        const pEndpoint = await p.text({ message: i18n.t('Enter your OpenAI-to-Anthropic Proxy Endpoint URL') });
        if (p.isCancel(pEndpoint)) return;
        endpoint = pEndpoint as string;
        const pKey = await p.text({ message: i18n.t('Enter your Claude API Key') });
        if (p.isCancel(pKey)) return;
        key = pKey as string;
      } else if (preset === 'ollama') {
        endpoint = 'http://localhost:11434/v1';
        key = 'ollama';
      } else if (preset === 'custom') {
        const pEndpoint = await p.text({ message: i18n.t('Enter custom API Endpoint URL') });
        if (p.isCancel(pEndpoint)) return;
        endpoint = pEndpoint as string;
        const pKey = await p.text({ message: i18n.t('Enter API Key') });
        if (p.isCancel(pKey)) return;
        key = pKey as string;
      }

      // Now fetch or ask for model
      let models: Model[] = [];
      if (key && endpoint) {
        try {
          models = await getModels(key, endpoint);
        } catch (e) { }
      }

      if (models.length > 0) {
        const selectedModel = (await p.select({
          message: i18n.t('Pick a model, or enter a custom one:'),
          options: [
            ...models.map((m: Model) => ({ value: m.id, label: m.id })),
            { value: 'custom', label: 'Enter custom model name...' }
          ],
        })) as string | symbol;
        if (p.isCancel(selectedModel)) return;
        model = selectedModel as string;
      } else {
        model = 'custom';
      }

      if (model === 'custom') {
        const pModel = await p.text({ message: i18n.t('Enter Model name (e.g. llama3, gpt-4o, etc)') });
        if (p.isCancel(pModel)) return;
        model = pModel as string;
      }

      await setConfigs([
        ['OPENAI_API_ENDPOINT', endpoint],
        ['OPENAI_KEY', key],
        ['MODEL', model]
      ]);
      p.outro(i18n.t('Provider and Model configured successfully!'));
    } else if (choice === 'SILENT_MODE') {
      const silentMode = await p.confirm({
        message: i18n.t('Enable silent mode?'),
      });
      if (p.isCancel(silentMode)) return;
      await setConfigs([['SILENT_MODE', silentMode ? 'true' : 'false']]);
    } else if (choice === 'LANGUAGE') {
      const language = (await p.select({
        message: i18n.t('Enter the language you want to use'),
        options: languagesOptions,
      })) as string;
      if (p.isCancel(language)) return;
      await setConfigs([['LANGUAGE', language]]);
      i18n.setLanguage(language);
    }
    if (choice === 'cancel') return;
    showConfigUI();
  } catch (error: any) {
    console.error(`\n${red('✖')} ${error.message}`);
    handleCliError(error);
    process.exit(1);
  }
};
