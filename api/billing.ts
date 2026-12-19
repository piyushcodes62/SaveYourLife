import type { IncomingMessage, ServerResponse } from 'node:http';
import { runNodeHandler } from '../server/adapters.ts';
import { handleBillingRequest } from '../server/billingHandler.ts';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await runNodeHandler(req, res, (nReq) => handleBillingRequest(nReq, { rawBody: nReq.rawBody }));
}
