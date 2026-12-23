/**
 * The door page on a phone (spec block wizard, "Proposed: Doors"): one line on top, the ways to start as 72px rows in
 * two groups (Start Fresh, Bring a League), each with its tag beside the title and a chevron, no radio circles; then the
 * sample league line. The league type is picked on Step 1, not on the door (the spec's Changes). Each row opens the
 * same door FunCreate's DoorList opens.
 */
import { Link } from "wouter";
import { SAMPLES_PATH } from "@/lib/siteSamples";
import { DOOR_PHONE_GROUPS, type Door } from "../fun/doors";
import { Chevron, OutCard, Sh } from "./OutsidePhone";

export function DoorsPhone({ onPick }: { onPick: (door: Door) => void }) {
  return (
    <div data-testid="doors-phone">
      <div className="onl" style={{ paddingTop: 12 }}>Friends join free with one link whichever way you go.</div>
      {DOOR_PHONE_GROUPS.map((g) => (
        <div key={g.title} role="group" aria-label={g.title}>
          <Sh title={g.title} />
          <OutCard>
            {g.doors.map((d) => (
              <button key={d.key} type="button" className="lrow nodot" style={{ minHeight: 72 }} onClick={() => onPick(d.key)} data-testid={`door-${d.key}`}>
                <span><b style={{ fontSize: 15 }}>{d.title}</b> <span className="tag">{d.tag}</span><span className="d">{d.desc}</span></span>
                <Chevron />
              </button>
            ))}
          </OutCard>
        </div>
      ))}
      {SAMPLES_PATH && <div className="onl" style={{ paddingBottom: 18 }}>Not sure yet? <Link href={SAMPLES_PATH} className="link">Open a sample league first.</Link></div>}
    </div>
  );
}
