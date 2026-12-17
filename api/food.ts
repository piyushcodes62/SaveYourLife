import type { IncomingMessage, ServerResponse } from 'node:http';
import { runNodeHandler } from '../server/adapters.ts';
import { handleFoodRequest } from '../server/foodHandler.ts';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await runNodeHandler(req, res, (nReq) => handleFoodRequest(nReq));
}
