import { HttpException } from '@nestjs/common';
import { z } from 'zod';
import type { Config } from './config.js';

export const modelRoles = ['planner', 'director', 'budget', 'critic'] as const;
export const modelSelections = z.object({
  planner: z.string().min(1).max(200).optional(),
  director: z.string().min(1).max(200).optional(),
  budget: z.string().min(1).max(200).optional(),
  critic: z.string().min(1).max(200).optional(),
}).strict();
export type ModelSelections = z.infer<typeof modelSelections>;
type ModelOption = { id: string; label: string; vision: boolean; free: boolean };

const routerCatalogSchema = z.object({ data: z.array(z.object({
  id: z.string(), name: z.string(),
  architecture: z.object({ input_modalities: z.array(z.string()), output_modalities: z.array(z.string()) }),
  supported_parameters: z.array(z.string()),
  pricing: z.object({ prompt: z.string(), completion: z.string() }),
})) });

export function modelLibrary(config: Config) {
  let cache: { expires: number; entries: ModelOption[] } | undefined;
  let loading: Promise<ModelOption[]> | undefined;
  const defaultId = `gemini:${config.GEMINI_MODEL}`;

  async function gatewayModels(): Promise<ModelOption[]> {
    if (!config.OPENROUTER_API_KEY || config.OPENROUTER_ENABLED !== 'true') return [];
    if (cache && cache.expires > Date.now()) return cache.entries;
    loading ??= (async () => {
      try {
        const response = await fetch('https://openrouter.ai/api/v1/models', { signal: AbortSignal.timeout(8000) });
        if (!response.ok) throw new Error('Model catalog request failed');
        const { data } = routerCatalogSchema.parse(await response.json());
        const entries = data.filter(model => !model.id.startsWith('openrouter/') &&
          model.architecture.input_modalities.includes('text') && model.architecture.output_modalities.includes('text') &&
          model.supported_parameters.includes('structured_outputs'))
          .map(model => ({ id: `openrouter:${model.id}`, label: model.name,
            vision: model.architecture.input_modalities.includes('image'),
            free: Number(model.pricing.prompt) === 0 && Number(model.pricing.completion) === 0 }));
        cache = { expires: Date.now() + 300_000, entries };
        return entries;
      } catch {
        throw new HttpException('The OpenRouter model catalog is temporarily unavailable', 503);
      } finally { loading = undefined; }
    })();
    return loading;
  }

  return {
    async list() {
      if (config.LOCAL_DEMO_MODE === 'true') return { models: [], gatewayUnavailable: false };
      const native = config.GEMINI_API_KEY
        ? [{ id: defaultId, label: `Gemini · ${config.GEMINI_MODEL}`, vision: true, free: false }]
        : [];
      try { return { models: [...native, ...await gatewayModels()], gatewayUnavailable: false }; }
      catch { return { models: native, gatewayUnavailable: true }; }
    },
    async validate(selections: ModelSelections) {
      if (config.LOCAL_DEMO_MODE === 'true') return {};
      const gateway = Object.values(selections).some(value => value?.startsWith('openrouter:'))
        ? await gatewayModels() : [];
      const resolved: ModelSelections = {};
      for (const role of modelRoles) {
        const id = selections[role] || defaultId;
        if (id === defaultId && config.GEMINI_API_KEY) { resolved[role] = id; continue; }
        const match = gateway.find(option => option.id === id);
        if (!match || (role === 'critic' && !match.vision)) {
          throw new HttpException(`Choose a compatible model for ${role}`, 400);
        }
        resolved[role] = id;
      }
      return resolved;
    },
  };
}
