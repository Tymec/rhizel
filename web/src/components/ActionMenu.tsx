import type { ReactNode } from "react";
import { strings } from "../strings";
import { Card, Row } from "./kit";
import { Sheet } from "./Sheet";

export type ActionMenuItem = {
  key: string;
  label: string;
  sub?: string;
  icon?: ReactNode;
  danger?: boolean;
  onSelect?: () => void;
  /** A destination: the row is a link, and the menu closes with the navigation. */
  to?: string;
};

type Props = {
  open: boolean;
  title: string;
  sub?: string;
  onClose: () => void;
  items: ActionMenuItem[];
};

/**
 * A short list of actions in a sheet (a centred dialog on wide screens): the app's pattern for a "more" or "add"
 * menu. A chosen item closes the menu first, so a sheet it opens is the only one on the stack.
 */
export function ActionMenu({ open, title, sub, onClose, items }: Props) {
  return (
    <Sheet open={open} title={title} sub={sub} closeLabel={strings.actions.close} onClose={onClose}>
      <Card>
        {items.map((it) => (
          <Row
            key={it.key}
            title={it.label}
            sub={it.sub}
            lead={it.icon}
            danger={it.danger}
            chevron
            to={it.to}
            onClick={
              it.to
                ? undefined
                : () => {
                    onClose();
                    it.onSelect?.();
                  }
            }
          />
        ))}
      </Card>
    </Sheet>
  );
}
