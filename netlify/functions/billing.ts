import { runWebHandler } from '../../server/adapters.ts';
import { handleBillingRequest } from '../../server/billingHandler.ts';

export default async function handler(request: Request, context?: { ip?: string }): Promise<Response> {
  return runWebHandler(request, (nReq) => handleBillingRequest(nReq, { rawBody: nReq.rawBody }), undefined, context?.ip);
}
