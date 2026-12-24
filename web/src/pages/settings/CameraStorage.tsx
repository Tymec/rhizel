import { CAMERA_STORAGE_ACTIONS, CAMERA_STORAGE_LIMITS, type CameraStorageAction } from "@rhizel/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useCameraStorage } from "../../api/cameraQueries";
import { usePatchSettings, useSettings } from "../../api/careQueries";
import { useEquipment } from "../../api/gearQueries";
import { useSingleFlight } from "../../api/singleFlight";
import { useHashScroll } from "../../areas";
import { sizeText } from "../../components/bytes";
import { AskDelete } from "../../components/cameras/AskDelete";
import { ChoiceField } from "../../components/cameras/ChoiceField";
import { StorageBar } from "../../components/cameras/StorageBar";
import { Card, Row } from "../../components/kit";
import { errorText, loadErrorText } from "../../components/SaveForm";
import { Skeleton } from "../../components/Skeleton";
import { useToast } from "../../components/Toast";
import { useOnline } from "../../offline/online";
import { strings } from "../../strings";

const S = strings.cameras.storage;
const MB = 1024 * 1024;
type Change = { camera_storage_mb?: number; camera_storage_full?: CameraStorageAction };

/** Settings › Data: what the timelapses take, their one limit and what happens at it. Only once there is a camera. */
export function CameraStorage() {
  const has = (useEquipment({ include_retired: true }).data ?? []).some((e) => e.kind === "camera");
  return has ? <Storage /> : null;
}

function Storage() {
  const online = useOnline();
  const toast = useToast();
  const qc = useQueryClient();
  const storage = useCameraStorage();
  const settings = useSettings().data;
  const save = useSingleFlight(usePatchSettings());
  /** A choice waiting for a yes because it deletes pictures, and how much. */
  const [asking, setAsking] = useState<{ change: Change; bytes: number } | null>(null);
  const patch = (p: Change) => {
    setAsking(null);
    save.mutate(p, {
      onError: (err) => toast.show(errorText(err)),
      onSettled: () => void qc.invalidateQueries({ queryKey: ["camera"] }),
    });
  };
  const choose = (change: Change) => {
    const next = { camera_storage_mb: mb, camera_storage_full: action, ...change };
    const over = (storage.data?.used_bytes ?? 0) - (next.camera_storage_mb ?? 0) * MB;
    if (next.camera_storage_full === "delete_oldest" && over > 0) setAsking({ change, bytes: over });
    else patch(change);
  };
  const ask = asking && (
    <div className="cam-opt-note">
      <AskDelete
        title={S.askOldest(sizeText(asking.bytes))}
        busy={save.isPending}
        onCancel={() => setAsking(null)}
        onDelete={() => patch(asking.change)}
      >
        {S.askOldestHint}
      </AskDelete>
    </div>
  );
  const v = storage.data;
  // What was asked for while it is on its way; what is saved if it fails.
  const asked = save.isPending ? save.variables : undefined;
  const mb = asked?.camera_storage_mb ?? settings?.camera_storage_mb;
  const action = asked?.camera_storage_full ?? settings?.camera_storage_full;
  useHashScroll(v !== undefined && mb !== undefined);
  return (
    <>
      <h2 id="camera-storage" className="settings-group-title">
        {S.title}
      </h2>
      {!v || mb === undefined ? (
        storage.error ? (
          <p className="form-error" role="alert">
            {loadErrorText(storage.error)}
          </p>
        ) : (
          <Skeleton kind="rows" rows={3} />
        )
      ) : (
        <>
          <Card className="cam-wrap">
            <div className="cam-opt-note">
              <StorageBar title={S.all} used={v.used_bytes} limit={mb * MB} />
              {v.disk && <span className="muted small">{S.free(sizeText(v.disk.free_bytes))}</span>}
            </div>
            {v.cameras.map((c) => (
              <Row
                key={c.equipment_id}
                to={`/equipment/${c.equipment_id}`}
                title={c.name}
                sub={S.cameraLine(c.pictures, c.active)}
                side={<span className="tabular">{sizeText(c.bytes)}</span>}
                chevron
              />
            ))}
          </Card>
          <Card className="cam-wrap">
            <fieldset className="cam-options" disabled={!online || save.isPending}>
              <ChoiceField
                label={S.limit}
                line={S.limitLine}
                value={mb}
                choices={S.limitChoices}
                custom={{ unit: S.limitUnit, limits: S.limitLimits, scale: 1024, ...CAMERA_STORAGE_LIMITS }}
                failed={save.error}
                onChange={(camera_storage_mb) => choose({ camera_storage_mb })}
              />
              {asking?.change.camera_storage_mb !== undefined && ask}
              <div className="cam-options" role="radiogroup" aria-label={S.atLimit}>
                <b className="cam-card-pad">{S.atLimit}</b>
                {CAMERA_STORAGE_ACTIONS.map((a) => (
                  <Row
                    key={a}
                    title={S.actions[a].title}
                    sub={S.actions[a].sub}
                    radio
                    current={action === a}
                    onClick={() => action !== a && choose({ camera_storage_full: a })}
                  />
                ))}
              </div>
              {asking?.change.camera_storage_full !== undefined && ask}
              <p className="muted small cam-card-pad">{S.floor}</p>
            </fieldset>
            {save.error && (
              <p className="form-error cam-card-pad" role="alert">
                {errorText(save.error)}
              </p>
            )}
          </Card>
        </>
      )}
      {!online && <small className="muted small">{strings.offline.needsConnection}</small>}
    </>
  );
}
