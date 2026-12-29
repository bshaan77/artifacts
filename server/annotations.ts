import { z } from "zod";

export const intent = z.enum(["comment", "fix", "change", "question", "approve"]);
export const priority = z.enum(["normal", "suggestion", "important", "blocking"]);
const coordinate = z.number().min(0).max(1);
const pixel = z.number().int().min(0).max(100000000);
const quote = z.string().trim().min(1).max(1000);

export const point = z
  .object({
    x: coordinate,
    y: coordinate,
    path: z.array(z.number().int().nonnegative()).max(32).optional(),
    tag: z.string().max(64).optional(),
    dx: coordinate.optional(),
    dy: coordinate.optional(),
    label: z.string().max(160).optional(),
    selector: z.string().max(300).optional(),
    viewport: z.object({ width: pixel, height: pixel, scrollX: pixel, scrollY: pixel }).optional(),
    quote: quote.optional(),
    width: coordinate.positive().optional(),
    height: coordinate.positive().optional(),
  })
  .refine((p) => {
    if (p.width === undefined && p.height === undefined) return true;
    return (
      p.width !== undefined &&
      p.height !== undefined &&
      p.x + p.width <= 1.000001 &&
      p.y + p.height <= 1.000001
    );
  }, "Select an area within the preview.");

export const cursor = z.object({
  x: coordinate,
  y: coordinate,
  path: z.array(z.number().int().nonnegative()).max(32).optional(),
  tag: z.string().max(64).optional(),
  dx: coordinate.optional(),
  dy: coordinate.optional(),
});
export const anchor = z.union([
  point,
  z.object({ points: z.array(point).min(2).max(8) }),
  z.object({ seconds: z.number().nonnegative() }),
  z.object({ line: z.number().int().positive(), quote: quote.optional() }),
  z.object({ page: z.number().int().positive() }),
  z.object({ quote, offset: pixel.optional() }).strict(),
]);
