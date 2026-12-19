import type { IncomingMessage, ServerResponse } from 'node:http';
import { runNodeHandler } from '../server/adapters.ts';
import { handleDataRequest } from '../server/dataHandler.ts';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await runNodeHandler(req, res, (nReq) => handleDataRequest(nReq));
}
