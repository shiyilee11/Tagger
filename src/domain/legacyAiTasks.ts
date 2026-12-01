import { z } from "zod";

// Preserve historical task metadata when importing and exporting older backups.
const batchSchema = z.object({
  id: z.string().max(100),
  tableId: z.string().max(100),
  boardVersion: z.number().int().nonnegative(),
  tableVersion: z.number().int().nonnegative(),
  boardRevision: z.string().max(100),
  annotationRevisions: z.record(z.string(), z.string().max(100)),
  createdAt: z.string().max(40),
  columnIds: z.array(z.string().max(100)).max(1000),
  hashes: z.record(z.string(), z.string().max(100)),
  suggestions: z
    .array(
      z.object({
        recordId: z.string().max(100),
        labelIds: z.array(z.string().max(100)).max(128),
        reason: z.string().max(8000),
        status: z.enum(["pending", "accepted", "rejected"]),
        model: z.string().max(200).optional(),
      }),
    )
    .max(5000),
});
export type LegacyAiBatch = z.infer<typeof batchSchema>;

export function parseLegacyAiBatches(input: unknown): LegacyAiBatch[] {
  return z.array(batchSchema).max(5000).parse(input);
}
