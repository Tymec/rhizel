import type { CameraFound } from "@rhizel/shared";
import { useEffect, useRef, useState } from "react";
import { useFoundCameras } from "../../api/cameraQueries";
import { strings } from "../../strings";
import { Card, Row } from "../kit";

const S = strings.cameras;

/**
 * The cameras that announced themselves, above the Add camera form's fields. Nothing shows while none are known. The
 * list arrives a second or two after the form: once the grower has touched the form it isn't put in above them any
 * more. (The form's own focus on its first field doesn't count.)
 */
export function FoundCameras({ online, onPick }: { online: boolean; onPick: (c: CameraFound) => void }) {
  const found = useFoundCameras(online).data?.cameras;
  const [list, setList] = useState<CameraFound[]>([]);
  const here = useRef<HTMLSpanElement>(null);
  const touched = useRef(false);

  useEffect(() => {
    const form = here.current?.closest("form");
    if (!form) return;
    const touch = () => {
      touched.current = true;
    };
    const events = ["pointerdown", "keydown", "input"] as const;
    for (const e of events) form.addEventListener(e, touch, true);
    return () => {
      for (const e of events) form.removeEventListener(e, touch, true);
    };
  }, []);

  useEffect(() => {
    if (found?.length && !touched.current) setList(found);
  }, [found]);

  if (!list.length) return <span ref={here} hidden />;
  return (
    <>
      <div className="field">
        <span className="field-label">{S.foundTitle}</span>
        <Card className="cam-found-row">
          {list.map((c) => (
            <Row
              key={c.url}
              title={c.name}
              sub={new URL(c.url).hostname}
              side={
                <button
                  type="button"
                  className="button-soft cam-found-add"
                  aria-label={S.foundAddName(c.name)}
                  onClick={() => onPick(c)}
                >
                  {S.foundAdd}
                </button>
              }
            />
          ))}
        </Card>
      </div>
      <span className="field-label">{S.typeIt}</span>
    </>
  );
}
