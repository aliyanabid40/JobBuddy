type JobWithMatchScore = {
  id: string;
  match_score: number;
};

type AiMatchScoreMap = Readonly<
  Record<string, { score: number } | null | undefined>
>;

/**
 * Order the visible jobs by the same score shown on each job card.
 * AI scores override the cached baseline when available.
 */
export function sortJobsByMatchScore<T extends JobWithMatchScore>(
  jobs: readonly T[],
  aiMatchMap: AiMatchScoreMap
): T[] {
  const scoreFor = (job: T) =>
    Math.min(Math.max(aiMatchMap[job.id]?.score ?? job.match_score ?? 0, 0), 100);

  return [...jobs].sort((left, right) => scoreFor(right) - scoreFor(left));
}
