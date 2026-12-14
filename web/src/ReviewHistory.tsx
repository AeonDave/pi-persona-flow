import type { AgentView, GraphState } from "../../src/reducer";
import type { ReviewSummary } from "../../shared/protocol";

const rounds = (n: number) => `${n} round${n === 1 ? "" : "s"}`;

/** The producer owns the verdict and deltas. Do not infer either from the running graph. */
export function CriticReview({ review }: { review: ReviewSummary }) {
  const { checks } = review;
  return <section className="inspector-section critic-review" aria-label="Critic review">
    <span className="eyebrow">CRITIC REVIEW</span>
    <div className="review-state"><strong>{review.status}</strong><span>{rounds(review.rounds)}</span></div>
    {checks?.map((check, index) => {
      const changes = [
        check.added && `${check.added} added`,
        check.fixed && `${check.fixed} fixed`,
        check.reopened && `${check.reopened} reopened`,
      ].filter(Boolean);
      return <div key={index} className="review-round">
        <span>Round {index + 1}</span><b>{check.open} open</b>
        {changes.length > 0 && <span>{changes.join(" · ")}</span>}
      </div>;
    })}
    {checks && (checks.length < review.rounds || !checks.length) &&
      <p>{review.rounds ? `No valid check for round ${review.rounds}` : "No review round started"}</p>}
  </section>;
}

/** LIVE prunes ended nodes from the canvas. Reach them from the owning instance instead. */
export function ReviewHistory({ graph, instance, onOpen }: {
  graph: GraphState;
  instance: { producerId: string; sessionId: string };
  onOpen: (key: string) => void;
}) {
  const rows = Object.values(graph.agents)
    .filter((agent): agent is AgentView & { review: NonNullable<AgentView["review"]> } =>
      agent.producerId === instance.producerId && agent.sessionId === instance.sessionId && !!agent.review)
    .sort((a, b) => b.review.seq - a.review.seq);
  if (!rows.length) return null;
  const recent = rows.slice(0, 5);
  return <section className="inspector-section" aria-label="Recent critic reviews">
    <span className="eyebrow">CRITIC REVIEWS · {recent.length < rows.length ? `${recent.length} of ` : ""}{rows.length}</span>
    {recent.map(({ key, id, review }) => <button className="review-link" type="button" key={key} onClick={() => onOpen(key)}>
      <span className="review-state"><strong>{review.status}</strong><span>{rounds(review.rounds)}</span></span>
      <span className="review-id" title={id}>{id}</span>
    </button>)}
  </section>;
}
