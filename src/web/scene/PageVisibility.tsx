import { useEffect } from "react";
import { useThree } from "@react-three/fiber";
import { stormDirector } from "../state/stormFx";
import { stormElapsedMs } from "../state/storm";
import { onPageHidden, pageClock, visibilityFrameloop } from "../state/visibility";

/**
 * Stops rendering while the tab is hidden and resumes without a jump (task 23.20). R3F resets its clock to
 * zero whenever the frame loop mode changes, so the scene time is saved before "never" and put back after
 * "always": hidden time does not count, and the first delta after the resume is an ordinary frame. The
 * page clock (storm, dawn, camera glides) freezes the same way, and the strike schedule is pushed to a
 * safe distance from now, so no backlog of strikes fires on return.
 */
export function PageVisibility() {
  const setFrameloop = useThree((s) => s.setFrameloop);
  const invalidate = useThree((s) => s.invalidate);
  const clock = useThree((s) => s.clock);
  useEffect(() => {
    let savedTime = 0;
    const apply = (hidden: boolean) => {
      if (hidden) {
        savedTime = clock.elapsedTime;
        setFrameloop(visibilityFrameloop(true));
        return;
      }
      setFrameloop(visibilityFrameloop(false));
      clock.elapsedTime = savedTime;
      const storm = stormElapsedMs();
      if (storm !== null) stormDirector.idle(storm);
      invalidate();
    };
    if (pageClock.hidden) apply(true);
    return onPageHidden(apply);
  }, [setFrameloop, invalidate, clock]);
  return null;
}
