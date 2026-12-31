---
name: Rhizel
description: A calm plant manager that shows what is due and stays quiet otherwise
colors:
  bg: "#0f1210"
  surface: "#191d1a"
  line: "#2c322d"
  hover: "#202622"
  text: "#eef1ed"
  muted: "#97a099"
  accent: "#7dbb98"
  accent-text: "#0f1a13"
  soft: "#1f2c24"
  warn: "#e2a265"
  warn-bg: "#3a2a1b"
  danger: "#f07174"
  danger-bg: "#2c161a"
  danger-solid: "#c6373c"
  danger-solid-text: "#ffffff"
  light-bg: "#f3f5f1"
  light-surface: "#ffffff"
  light-line: "#dbe0d8"
  light-hover: "#eaeee7"
  light-text: "#161a17"
  light-muted: "#5a625c"
  light-accent: "#2f6b4f"
  light-accent-text: "#ffffff"
  light-soft: "#e3eee7"
  light-warn: "#87460c"
  light-warn-bg: "#f6e8da"
  light-danger: "#b3261e"
  light-danger-bg: "#fdecea"
typography:
  page-title:
    fontFamily: "Manrope Variable, system-ui, sans-serif"
    fontSize: "34px"
    fontWeight: 800
  page-title-phone:
    fontFamily: "Manrope Variable, system-ui, sans-serif"
    fontSize: "26px"
    fontWeight: 800
  dialog-title:
    fontFamily: "Manrope Variable, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 800
  heading:
    fontFamily: "Manrope Variable, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 800
  row-name:
    fontFamily: "Manrope Variable, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 700
  body:
    fontFamily: "Manrope Variable, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 500
    lineHeight: 1.45
  description:
    fontFamily: "Manrope Variable, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 500
  menu-phone:
    fontFamily: "Manrope Variable, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 600
rounded:
  r8: "8px"
  r12: "12px"
  r16: "16px"
  r20: "20px"
  r-round: "999px"
spacing:
  s2: "2px"
  s4: "4px"
  s8: "8px"
  s12: "12px"
  s16: "16px"
  s20: "20px"
  s24: "24px"
  s40: "40px"
  s48: "48px"
  s64: "64px"
components:
  button-main:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-text}"
    rounded: "{rounded.r12}"
    padding: "0 16px"
    height: "44px"
  button-plain:
    textColor: "{colors.text}"
    rounded: "{rounded.r12}"
    padding: "0 16px"
    height: "44px"
  button-danger:
    backgroundColor: "{colors.danger-solid}"
    textColor: "{colors.danger-solid-text}"
    rounded: "{rounded.r12}"
    padding: "0 16px"
    height: "44px"
  card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.r16}"
  row:
    textColor: "{colors.text}"
    typography: "{typography.row-name}"
    padding: "8px 16px"
    height: "60px"
  dialog:
    backgroundColor: "{colors.bg}"
    rounded: "{rounded.r20}"
---

# Design System: Rhizel

This is the short picture. The rules are in the [style guide](docs/spec/08-ui-style-guide.md), the values in `web/src/styles/base.css`, and the living version in the app: Settings › Developer › Style guide. When they differ, the code wins: fix this file.

## Overview

Rhizel is a tool someone opens for under a minute, often standing next to their plants with one hand free. It looks like one calm list: sage green on quiet surfaces, bold names, plain words. Nothing decorates; a colour, an icon or a card is there because it says something.

The bar is that everything of one kind looks and works the same on every screen, so a screen never has to be learned.

## Colors

- **Sage** (`accent`) is for the one main thing on a screen, switches that are on, and pictures. Never for decoration.
- **Orange** (`warn`) means late or needs a look. **Red** (`danger`) means a leak, an emergency or ending something. Neither appears when all is well.
- Everything else is the page, the card on it, the line between rows and two strengths of text.
- The app follows the device's light or dark setting; light has its own values (the `light-` colours above; in the code both have the same names). There are six colour schemes. Each one fills in the same names for dark and light, so a screen never names a colour itself.
- A state is never shown by colour alone: it also has a word or an icon.

## Typography

One typeface, Manrope, in eight sizes. Weight does the rest: names and headings are bold, text is medium. Labels and headings are in sentence case. Numbers in a column use tabular figures.

## Layout

- Ten steps of space, and closer means it belongs together: 8 from a heading to its card, 12 from a picture to its text, 16 inside a card, 20 between cards.
- One clean vertical list is the default. A page gets a second column on a PC only when both have something to say.
- On a phone: one column, the menu within reach of the thumb, 44 px for everything you tap.

## Elevation & Depth

Flat. Cards sit on the page with a thin line around them. A dialog dims the page behind it instead of casting a shadow; only the phone's round `+` button has one.

## Shapes

The bigger the thing, the rounder: 8 inside a bar, 12 for buttons, fields and pictures, 16 for cards, 20 for dialogs. Switches and meters are fully round.

## Components

- **Buttons** come in one size. Green is the one main thing, outlined is anything else, red ends or removes and only appears inside its question.
- **Rows** always go picture, name, description, value, arrow. The arrow means "this opens".
- **States** are one strip: all well, to do, waiting, needs a look, danger.
- **Choices**: a bar for a few short words, tiles for pictures, a list for longer answers, a menu for a list that can grow.
- **Dialogs** have the title at the left, close at the right, and the main button first at the bottom.
- **Icons** are line drawings, and one drawing has one meaning everywhere.

## Do's and Don'ts

- **Do** use an existing part. If none fits, change the part for every place at once.
- **Do** let a screen with nothing to do look like nothing to do.
- **Do** put a new feature behind a job, a warning, a line in Details or a history entry.
- **Don't** put a card inside a card, or a coloured bar along one side of a card.
- **Don't** use small uppercase labels above headings.
- **Don't** make something tappable look like plain text, or plain text look tappable.
- **Don't** make a safety warning quieter to keep a screen calm.
