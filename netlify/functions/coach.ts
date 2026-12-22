import { runWebHandler } from '../../server/adapters.ts';
import { handleCoachRequest } from '../../server/coachHandler.ts';

export default async function handler(request: Request, context?: { ip?: string }): Promise<Response> {
  return runWebHandler(request, (nReq) => handleCoachRequest(nReq), undefined, context?.ip);
}
