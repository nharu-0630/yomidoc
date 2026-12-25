import { os } from "@orpc/server";
import type { Ctx } from "./app";
export const procedure = os.$context<{ c: Ctx }>();
