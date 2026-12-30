import { z } from "zod";

export const blockCoordinates = {
  x: z.number().int().min(-30_000_000).max(30_000_000).describe("Block X coordinate."),
  y: z.number().int().min(-4096).max(4096).describe("Block Y coordinate."),
  z: z.number().int().min(-30_000_000).max(30_000_000).describe("Block Z coordinate."),
};
