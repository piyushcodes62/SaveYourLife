import { runWebHandler } from '../../server/adapters.ts';
import { handleDataRequest } from '../../server/dataHandler.ts';

export default async function handler(request: Request, context?: { ip?: string }): Promise<Response> {
  return runWebHandler(request, (nReq) => handleDataRequest(nReq), undefined, context?.ip);
}
