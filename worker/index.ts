import { handleTtsApiRequest, type TtsWorkerEnv } from './ttsHandler';

interface WorkerEnv extends TtsWorkerEnv {
  ASSETS: {
    fetch: (request: Request) => Promise<Response>;
  };
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/tts' || url.pathname === '/api/tts/') {
      return handleTtsApiRequest(request, env);
    }
    return env.ASSETS.fetch(request);
  },
};
