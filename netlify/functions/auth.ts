import { runWebHandler } from '../../server/adapters.ts';
import { handleAuthRequest } from '../../server/authHandlers.ts';

export default async function handler(request: Request, context?: { ip?: string }): Promise<Response> {
  return runWebHandler(request, (nReq) => handleAuthRequest(nReq), undefined, context?.ip);
}
