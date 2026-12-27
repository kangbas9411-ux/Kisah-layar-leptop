import { handleTtsApiRequest, type TtsWorkerEnv } from '../../worker/ttsHandler';

interface PagesContext {
  request: Request;
  env: TtsWorkerEnv;
}

export async function onRequest(context: PagesContext): Promise<Response> {
  return handleTtsApiRequest(context.request, context.env);
}
