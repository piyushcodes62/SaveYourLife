import type { IncomingMessage, ServerResponse } from 'node:http';
import { runNodeHandler } from '../server/adapters.ts';
import { handleCoachRequest } from '../server/coachHandler.ts';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await runNodeHandler(req, res, (nReq) => handleCoachRequest(nReq));
}
