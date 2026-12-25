/** Every user-visible string lives here, so a second UI language can be added later. One file per area. */

import { about } from "./about";
import { activity } from "./activity";
import { aliases } from "./aliases";
import { areas } from "./areas";
import { assistants } from "./assistants";
import { cameras } from "./cameras";
import { care } from "./care";
import { common } from "./common";
import { costs } from "./costs";
import { data } from "./data";
import { external } from "./external";
import { feedback } from "./feedback";
import { gallery } from "./gallery";
import { gear } from "./gear";
import { gearBadges } from "./gearBadges";
import { guideStrings } from "./guides";
import { heat } from "./heat";
import { kinds } from "./kinds";
import { light } from "./light";
import { nodes } from "./nodes";
import { offline } from "./offline";
import { packets } from "./packets";
import { password } from "./password";
import { places } from "./places";
import { plants } from "./plants";
import { propagation } from "./propagation";
import { safety } from "./safety";
import { sensors } from "./sensors";
import { settings } from "./settings";
import { extras, more, plantFocus, shortAdd, welcome } from "./start";
import { styleGuide } from "./styleGuide";
import { wishes } from "./wishes";

export const strings = {
  ...common,
  ...plants,
  ...care,
  ...cameras,
  ...propagation,
  ...packets,
  ...places,
  ...areas,
  ...settings,
  ...activity,
  ...assistants,
  ...about,
  ...data,
  ...nodes,
  ...offline,
  ...wishes,
  ...feedback,
  ...gear,
  ...light,
  ...costs,
  ...sensors,
  ...safety,
  ...gallery,
  ...gearBadges,
  ...aliases,
  ...external,
  ...styleGuide,
  ...heat,
  ...guideStrings,
  welcome,
  more,
  extras,
  shortAdd,
  plantFocus,
  password,
  kinds,
} as const;
