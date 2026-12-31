import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Link, type LinkProps } from "react-router";
import { Icon, type IconName } from "../icons";

const LOOKS = { main: "button-main", plain: "button-soft", danger: "button-danger", link: "link-button" };

type Look = {
  /** main: the one thing to do here. danger: the last step of removing or ending. link: Undo, Back and Show all. */
  look?: keyof typeof LOOKS;
  icon?: IconName;
  children: ReactNode;
};
type Props = Look &
  (
    | ({ to: string } & Omit<LinkProps, "to" | "className">)
    | ({ to?: undefined } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className">)
  );

/** Every button with words on it. With `to` it is a link that looks the same. */
export function Button({ look = "plain", icon, children, ...rest }: Props) {
  const body = (
    <>
      {icon && <Icon name={icon} size={18} />}
      {children}
    </>
  );
  if (rest.to !== undefined)
    return (
      <Link {...rest} className={LOOKS[look]}>
        {body}
      </Link>
    );
  const { to: _, ...button } = rest;
  return (
    <button type="button" {...button} className={LOOKS[look]}>
      {body}
    </button>
  );
}
