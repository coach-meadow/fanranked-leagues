/**
 * The phone roster's swiping stat line, the one home of its mechanics (the hosted Team page's PhoneRoster and the
 * synced league look's full stat sets both draw it): a row of labels and the rows under it sit in two scroll boxes
 * that follow each other sideways, with no scroll bar, while each row's slot, name and club stay pinned.
 */
import { useRef, type RefObject } from "react";

/** A row's band that stays put while its stat line swipes: as wide as the scroll box (container units), pinned left.
 *  The scroll box it sits in must be SWIPE_BODY, which names the container. */
export const SWIPE_PINNED = "sticky left-0 w-[100cqw]";
/** The labels' scroll box. */
export const SWIPE_HEAD = "no-scrollbar overflow-x-auto";
/** The rows' scroll box, the container SWIPE_PINNED measures. */
export const SWIPE_BODY = "no-scrollbar overflow-x-auto [container-type:inline-size]";

const follow = (from: HTMLDivElement | null, to: HTMLDivElement | null) => {
  if (from && to && to.scrollLeft !== from.scrollLeft) to.scrollLeft = from.scrollLeft;
};

export interface SwipeBox { ref: RefObject<HTMLDivElement>; onScroll: () => void }

/** The two scroll boxes' props: spread `head` on the labels' box and `body` on the rows' box. */
export function useSwipeLine(): { head: SwipeBox; body: SwipeBox } {
  const head = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  return {
    head: { ref: head, onScroll: () => follow(head.current, body.current) },
    body: { ref: body, onScroll: () => follow(body.current, head.current) },
  };
}
