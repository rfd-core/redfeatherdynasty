import { NextFunction, Request, Response } from "express";
export interface VerifiedOperator { uid: string; email: string; emailVerified: boolean; }
declare module "express-serve-static-core" { interface Request { operator?: VerifiedOperator; } }
export async function requireVerifiedOperator(req: Request, res: Response, next: NextFunction): Promise<void> {
  const expected = process.env.RFD_AGENT_SECRET;
  if (!expected) { res.status(500).json({ ok: false, error: "Server missing RFD_AGENT_SECRET." }); return; }
  const h = req.header("x-rfd-agent-secret");
  const a = req.headers.authorization || "";
  const b = a.startsWith("Bearer ") ? a.slice(7).trim() : "";
  if ((h || b) !== expected) { res.status(401).json({ ok: false, error: "Unauthorized sovereign operator token." }); return; }
  req.operator = { uid: "sovereign-operator", email: "antownwilliams1978@gmail.com", emailVerified: true };
  next();
}
