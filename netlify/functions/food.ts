import { runWebHandler } from '../../server/adapters.ts';
import { handleFoodRequest } from '../../server/foodHandler.ts';

export default async function handler(request: Request, context?: { ip?: string }): Promise<Response> {
  return runWebHandler(request, (nReq) => handleFoodRequest(nReq), undefined, context?.ip);
}
