import { Icon } from '@/icons';
import { showRailTab } from '@/state/actions';
import { useStore } from '@/state/store';
import { Tip } from '@/ui';
import { hasReview, reviewLabel, reviewWords } from './review-word';
import './review-mark.css';

/**
 * Beside the title's crumbs: how many changed files the person has not looked at since they changed
 * (`SessionMeta.review`), as "3 to review" in the crumbs' own tone. A click opens the Changes tab,
 * which opens on New while anything is new. Nothing at 0.
 */
export function ReviewMark({ sessionId }: { sessionId: string }) {
  const review = useStore((s) => s.sessions[sessionId]?.review);
  const many = useStore((s) => s.sessions[sessionId]?.reviewMany);
  if (!hasReview(review, many)) return null;
  return (
    <Tip label="Open Changes">
      <button type="button" className="review-mark" aria-label={`${reviewLabel(review, many)}. Open Changes`} onClick={() => showRailTab('changes')}>
        <Icon name="diff" size={13} />
        <span className="num">{reviewWords(review, many)}</span>
      </button>
    </Tip>
  );
}
