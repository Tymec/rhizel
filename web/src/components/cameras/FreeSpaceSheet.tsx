import { CAMERA_SPACE_ACTIONS, type CameraSpaceAction } from "@rhizel/shared";
import { useState } from "react";
import { useCameraSpace, useFreeSpace } from "../../api/cameraQueries";
import { useSingleFlight } from "../../api/singleFlight";
import { useOnline } from "../../offline/online";
import { strings } from "../../strings";
import { sizeText } from "../bytes";
import { Card, Row } from "../kit";
import { errorText, loadErrorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import { Skeleton } from "../Skeleton";

const S = strings.cameras.storage;

/** Three ways to delete some of one camera's timelapse. Each asks first; nothing here deletes by itself. */
export function FreeSpaceSheet({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const online = useOnline();
  const space = useCameraSpace(id);
  const free = useSingleFlight(useFreeSpace(id));
  const [asking, setAsking] = useState<CameraSpaceAction | null>(null);
  const v = space.data;
  return (
    <Sheet
      open
      title={S.freeUp}
      sub={v ? `${name} · ${sizeText(v.bytes)}` : name}
      closeLabel={strings.actions.close}
      onClose={onClose}
    >
      {free.data && (
        <p role="status">
          <b>{S.freed(free.data.pictures, sizeText(free.data.bytes))}</b>
        </p>
      )}
      {asking ? (
        <div className="notice-warn stack-tight" role="alert">
          <b>{S.space[asking].ask}</b>
          <span className="small">{`${S.space[asking].hint} ${S.stays}`}</span>
          <div className="row-actions">
            <button type="button" className="button-soft" onClick={() => setAsking(null)}>
              {strings.actions.cancel}
            </button>
            <button
              type="button"
              className="button-danger"
              disabled={!online || free.isPending}
              onClick={() => free.mutate(asking, { onSettled: () => setAsking(null) })}
            >
              {S.delete}
            </button>
          </div>
        </div>
      ) : v ? (
        <Card className="cam-wrap">
          {CAMERA_SPACE_ACTIONS.map((a) => {
            const some = v.frees[a].pictures > 0;
            return (
              <Row
                key={a}
                title={S.space[a].title}
                sub={some ? (a === "all" ? S.freesAll : S.frees)(sizeText(v.frees[a].bytes)) : S.nothing}
                dim={!some}
                chevron={some}
                onClick={
                  some && online
                    ? () => {
                        free.reset();
                        setAsking(a);
                      }
                    : undefined
                }
              />
            );
          })}
        </Card>
      ) : (
        !space.error && <Skeleton kind="rows" rows={3} />
      )}
      {!asking && v && <p className="muted small">{S.asksFirst}</p>}
      {(free.error || space.error) && (
        <p className="form-error" role="alert">
          {free.error ? errorText(free.error) : loadErrorText(space.error)}
        </p>
      )}
      {!online && <p className="muted small">{strings.offline.needsConnection}</p>}
    </Sheet>
  );
}
