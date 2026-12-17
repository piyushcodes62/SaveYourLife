import type { IncomingMessage, ServerResponse } from 'node:http';
import { runNodeHandler } from '../server/adapters.ts';
import { handleAuthRequest } from '../server/authHandlers.ts';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await runNodeHandler(req, res, (nReq) => handleAuthRequest(nReq));
}
