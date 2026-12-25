import type { CameraErrorReason } from "@rhizel/shared";
import { count } from "./count";

const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const dayMonth = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const dayMonthYear = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
/** "9 Dec", with the year once it isn't this one. */
const day = (d: Date) => (d.getFullYear() === new Date().getFullYear() ? dayMonth : dayMonthYear).format(d);
const isToday = (d: Date) => d.toDateString() === new Date().toDateString();
const full = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
/** "today 14:02", or "23 Dec 14:02" for an older day. */
const when = (iso: string) => {
  const d = new Date(iso);
  return isToday(d) ? `today ${time.format(d)}` : `${day(d)} ${time.format(d)}`;
};

const lightList = (lights: { name: string; on_at: string; off_at: string }[]) => {
  const all = lights.map((l) => `${l.name} is on (${l.on_at} to ${l.off_at})`);
  return all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} or ${all.at(-1)}`;
};
const noLight = "No light on a schedule reaches what it sees, so pictures are taken from 08:00 to 20:00.";

/** "5 seconds", "minute", "2 hours": what follows "every". */
const span = (s: number) => {
  const [n, unit] = s % 3600 === 0 ? [s / 3600, "hour"] : s % 60 === 0 ? [s / 60, "minute"] : [s, "second"];
  return n === 1 ? unit : `${n} ${unit}s`;
};
/** A timelapse's pace in one line. */
const pace = (min: number) =>
  min === 1440 ? "One picture a day" : `One picture ${min === 60 ? "each" : "every"} ${span(min * 60)} the light is on`;

/** What to do about a reason there's no picture, where CAMERA_ERROR_MESSAGES doesn't already say it. */
const ADVICE: Partial<Record<CameraErrorReason, string>> = {
  not_a_picture: "Copy the picture address, not the page you watch it on.",
  unreachable: "Check the address, and that the camera is plugged in and on your Wi-Fi.",
  login_refused: "Check the user name and password, or the token.",
  login_needed: "Choose Password or Token above and fill it in.",
  login_unsupported: "Use a camera or program that takes a user name and password, or a token.",
  video_stream: "go2rtc can make a picture address from a video stream.",
  bad_image: "Try again, or use another picture address from the camera.",
  address_refused: "Only cameras on your own home network can be used.",
  error_answer: "Check the address and the login.",
  not_a_video: "Look for an MJPEG address, not the page you watch it on or a picture address.",
  no_frames: "Check that the camera is on. Some cameras play for one viewer at a time.",
};

export const cameras = {
  cameras: {
    one: "Camera",
    many: "Cameras",
    addTitle: "Add camera",
    foundTitle: "Found on your network",
    foundAdd: "Add",
    foundAddName: (name: string) => `Add ${name}`,
    foundSub: (name: string) => `Found: ${name}`,
    typeIt: "Or type it in",
    sentByCamera: "Sent by the camera",
    name: "Name",
    namePlaceholder: "Shelf cam",
    address: "Picture address",
    addressHint: "Any web address that gives a picture. Used everywhere in Rhizel.",
    help: "Where do I find it?",
    login: "Login",
    loginNone: "None",
    loginPassword: "Password",
    loginToken: "Token",
    username: "User name",
    password: "Password",
    token: "Token",
    haHint: "In Home Assistant: your profile, Security, Long-lived access tokens.",
    loginPrivacy: "The login stays on your server. It is never shown again and never put in an export.",
    loginSaved: "Saved. It can't be shown, only replaced.",
    loginKept: "The saved login is kept.",
    replace: "Replace",
    loginNoneSaved: "None",
    test: "Test picture",
    testing: "Testing…",
    tested: "Got a picture. Not the right view? Move the camera and test again.",
    testAgain: "The address or login changed. Test the camera again.",
    testFirst: "Test the camera to see its picture",
    testAlt: "Test picture from the camera",
    advice: ADVICE,
    localHint: "An address ending in .local often doesn't work from the server. Use the camera's IP address instead.",
    looksAt: "What does it look at?",
    wholeRoomNote: (room: string) => `Everything in ${room}, now and later.`,
    nothingTicked: (room: string) => `Nothing ticked: it shows on the ${room} page only.`,
    liveAddress: "Live video address (optional)",
    liveHint: "An MJPEG video address. It often ends in /stream or /video.",
    testLive: "Test live video",
    testedLive: "Live video works. This is its first picture.",
    testLiveAlt: "First picture of the live video",
    testLiveAgain: "The live video address or the login changed. Test live video again.",
    aboutLive: (problem: string) => `Live video: ${problem}`,
    save: "Save",
    changeTitle: "Camera address",
    replaceTitle: "Camera login",
    helpTitle: "Where do I find it?",
    helpSub: "Picture address",
    helpIntro: "Tap one for the address to copy, with the parts to change marked.",
    helpChange: "Change the marked parts to your own.",
    copy: "Copy address",
    copied: "Copied",
    copyFailed: "Couldn't copy. Press and hold the address to copy it.",
    homeAssistant: "Home Assistant",
    homeAssistantSub: "Any camera you already have there",
    homeAssistantNote: "Choose Token as the login.",
    go2rtc: "go2rtc",
    go2rtcSub: "USB, Tapo, Reolink and most Wi-Fi cameras",
    go2rtcNote: "Use the name you gave the camera in go2rtc.",
    esp32: "ESP32-CAM",
    esp32Sub: "The camera gives a picture by itself",
    esp32Note: "The last part depends on the program on the board.",
    other: "Something else",
    otherSub: "Look for “snapshot” or “still image” in its manual",

    cardNow: "Now",
    cardThen: (iso: string) => when(iso).replace(/^t/, "T"),
    every: (s: number) => `New picture every ${span(s)}`,
    checked: (s: number) => `Checked for a new picture every ${span(s)}`,
    open: (name: string) => `Open ${name}`,
    pictureAlt: (name: string) => `Picture from ${name}`,
    waiting: "Waiting for the first picture",
    waitingSub: "This can take a few seconds.",
    failed: "Couldn't load the picture",
    retryingSoon: "Trying again.",
    cantReach: (name: string) => `Can't reach ${name}`,
    lastPicture: (iso: string) => `Last picture ${when(iso)}.`,
    pluggedIn: "Is it plugged in and on the Wi-Fi?",
    retrying: "Trying again every minute",
    notRetrying: "Not trying again until you fix it",
    connecting: "Connecting…",
    tryNow: "Try now",
    refused: "The camera refused the login",
    refusedSub: "Its user name or password was changed. Not trying again until you fix it.",
    missing: "The camera needs its login again",
    missingSub: "The saved login is gone. Not trying again until you fix it.",
    enterLogin: "Enter login",
    notPicture: (name: string) => `${name} gave no picture`,
    offline: "No connection to Rhizel",
    offlineSub: "Pictures come back when it does.",
    noAddress: "No picture address yet",
    addAddress: "Add the picture address",
    noPicture: "No picture",
    live: "Live",
    watchLive: "Watch live",
    stopLive: "Stop",
    livePlaying: "Plays until you leave this page",
    noLive: "No live video from the camera.",
    stillWorks: "Pictures still work.",
    more: (n: number) => count(n, "more camera"),
    sees: (names: string[], n: number) => (n === 0 ? "" : n <= 1 ? `sees ${names[0]}` : `sees ${count(n, "thing")}`),

    savePicture: "Save this picture",
    saveTo: "Save to the photos of",
    batchChip: (name: string) => `${name} · batch`,
    caption: "Caption",
    saved: "Photo added",
    gone: "That picture is no longer kept.",
    newest: "Use the newest picture",

    time: (iso: string) => full.format(new Date(iso)),
    settings: "Camera settings",
    menu: "More",
    looksLine: (names: string) => (names ? `Sees ${names}. ` : ""),
    pinch: "Pinch to zoom.",
    footer: "Pictures stay on your server. A camera is for looking: it never controls anything.",

    now: "Now",
    seesTitle: "Sees",
    seesNothing: "Nothing yet. It shows on the room page only.",
    change: "Change",
    connection: "Connection",
    addressRow: "Picture address",
    liveRow: "Live video address",
    liveNone: "None",

    options: {
      title: "Options",
      custom: "Custom",
      set: "Save",
      range: (limits: string) => `From ${limits}.`,
      outOfRange: (limits: string) => `Type a whole number from ${limits}.`,
      outOfRangeSize: (limits: string) => `Type a size from ${limits}.`,
      show: "Show pictures",
      showLine: "A new picture while you look · Nothing stored",
      showChoices: [
        { value: 5, label: "5 s" },
        { value: 10, label: "10 s" },
        { value: 30, label: "30 s" },
        { value: 60, label: "1\u00a0min" },
      ],
      seconds: "seconds",
      showLimits: "2 to 3600 seconds (1 hour)",
      save: "Save pictures",
      saveLine: (on: boolean) => `A Save this picture button${on ? "" : " · Nothing stored"}`,
      timelapse: "Timelapse",
      offLine: "Keeps pictures over time · Nothing stored",
      holds: (n: number, size: string) => `${count(n, "picture")}, ${size}`,
      stopped: "Stopped",
      stoppedLine: {
        limit: "Stopped: storage is full",
        disk: "Stopped: the server's disk is nearly full",
      },
      howOften: "How often",
      howOftenLine: "While the light is on",
      howOftenChoices: [
        { value: 60, label: "Every hour" },
        { value: 180, label: "3 hours" },
        { value: 1440, label: "Once a day" },
      ],
      minutes: "minutes",
      howOftenLimits: "10 to 1440 minutes (1 day)",
      keep: "Keep every picture for",
      keepChoices: [
        { value: 30, label: "30 days" },
        { value: 90, label: "90 days" },
      ],
      days: "days",
      keepLimits: "1 to 3650 days",
      daily: "Then keep one a day",
      dailyOn: "Older days keep one picture each",
      dailyOff: "Older pictures are deleted",
      askKeep: {
        daily: (days: number) => `Keep only one picture a day after ${count(days, "day")}?`,
        none: (days: number) => `Delete every picture older than ${count(days, "day")}?`,
      },
      askKeepHint: "Pictures you have now are deleted too, at the next daily clean-up.",
      backups: "Put in backups",
      backupsOff: "Not included: backups stay small",
      backupsOn: (size: string, n: number) => `About ${size} more in your ${count(n, "backup")}`,
      estimate: (size: string, days: number) => `About ${size} after ${count(days, "day")}`,
      estimateAfter: (size: string) => `Then about ${size} more each day`,
      server: "Server",
      disk: (free: string, total: string) => `${free} free of ${total}`,
      allCameras: "All cameras",
      used: (used: string, limit: string) => `${used} of ${limit}`,
      own: "Its own timelapse",
      ownLine: "My camera makes its own timelapse",
      ownLinked: "Opens the camera's page, outside Rhizel · Nothing stored",
      addLink: "Add link",
      open: "Open",
      openName: "Open the camera's timelapse page",
      changeLink: "Change link",
      removeLink: "Remove link",
      linkLabel: "Address of the camera's page",
      linkHint: "The page on the camera's own computer where you watch its timelapse.",
      linkNote: "Opens outside Rhizel. Nothing is stored here.",
    },
    storage: {
      title: "Camera storage",
      all: "All cameras together",
      free: (size: string) => `${size} free on the server`,
      cameraLine: (n: number, active: boolean) => `Timelapse · ${count(n, "picture")}${active ? "" : " · not in use"}`,
      limit: "Limit for all cameras",
      limitLine: "Timelapse pictures count. Saved photos don't.",
      limitChoices: [
        { value: 500, label: "500\u00a0MB" },
        { value: 1024, label: "1\u00a0GB" },
        { value: 2048, label: "2\u00a0GB" },
        { value: 5120, label: "5\u00a0GB" },
      ],
      limitUnit: "GB",
      limitLimits: "0.1 to 1024 GB (1 TB)",
      atLimit: "At the limit",
      actions: {
        stop: { title: "Stop taking new pictures and tell me", sub: "Never deletes on its own" },
        delete_oldest: { title: "Delete the oldest pictures to make room", sub: undefined },
        warn: { title: "Only warn me and keep taking", sub: undefined },
      },
      askOldest: (size: string) => `Delete about ${size} of the oldest pictures?`,
      askOldestHint: "The timelapses take more than this limit, so the oldest pictures of all cameras go first.",
      floor: "Whatever you choose, it stops when the server has under 2 GB free.",
      full: "Camera storage is full",
      over: "Camera storage is over its limit",
      diskFull: "The server's disk is nearly full",
      stoppedSince: (iso: string) => `No new timelapse pictures since ${when(iso)}. Nothing was deleted.`,
      deletingSince: (iso: string) => `Since ${when(iso)} the oldest timelapse pictures make room for new ones.`,
      warnSince: (iso: string) => `Since ${when(iso)}. New timelapse pictures are still taken.`,
      diskSince: (iso: string) =>
        `No new timelapse pictures since ${when(iso)}, until 2 GB is free. Nothing was deleted.`,
      freeUp: "Free up space",
      changeLimit: "Change limit",
      space: {
        keep_daily: {
          title: "Keep one picture a day",
          ask: "Keep one picture a day?",
          hint: "The other pictures are deleted.",
        },
        older_than_30: {
          title: "Delete pictures older than 30 days",
          ask: "Delete pictures older than 30 days?",
          hint: "Newer pictures stay.",
        },
        all: {
          title: "Delete the whole timelapse",
          ask: "Delete the whole timelapse?",
          hint: "Every timelapse picture of this camera is deleted.",
        },
      },
      frees: (size: string) => `Frees about ${size}`,
      freesAll: (size: string) => `Frees ${size}`,
      nothing: "Nothing to free",
      asksFirst: "Each one asks before it deletes.",
      stays: "Photos you saved stay. This can't be undone.",
      delete: "Delete",
      freed: (n: number, size: string) => `Freed ${size}: ${count(n, "picture")} deleted.`,
    },

    timelapse: {
      title: "Timelapse",
      many: "Timelapses",
      pace,
      since: (n: number, iso: string) => `${count(n, "picture")} since ${day(new Date(iso))}`,
      kept: (n: number) => `Disabled. The ${n === 1 ? "picture is" : `${n} pictures are`} kept`,
      unused: (n: number) => `Not in use. The ${n === 1 ? "picture is" : `${n} pictures are`} kept.`,
      watch: "Watch the timelapse",
      hours: (lights: { name: string; on_at: string; off_at: string }[]) =>
        lights.length ? `Pictures are taken while ${lightList(lights)}.` : noLight,
      noLightToo: "With no light on a schedule: 08:00 to 20:00.",
      next: (iso: string) => {
        const d = new Date(iso);
        if (d.getTime() <= Date.now()) return "A picture is being taken now.";
        return `Next picture ${isToday(d) ? "" : `${day(d)} `}at ${time.format(d)}.`;
      },
      sub: (name: string, first: string, last: string, n: number) => {
        const a = new Date(first);
        const b = new Date(last);
        const range = isToday(a) ? "today" : `${day(a)} to ${isToday(b) ? "today" : day(b)}`;
        return `${name} · ${range} · ${count(n, "picture")}`;
      },
      end: (iso: string) => (isToday(new Date(iso)) ? "Today" : day(new Date(iso))),
      time: (iso: string) => `${day(new Date(iso))} ${time.format(new Date(iso))}`,
      alt: (name: string, iso: string) => `${name}, ${day(new Date(iso))} ${time.format(new Date(iso))}`,
      slider: "Picture",
      play: "Play",
      pause: "Pause",
      modes: "Which pictures",
      day: "One a day",
      hour: "Every picture",
      empty: "No pictures yet",
      first: (iso: string) => {
        const d = new Date(iso);
        if (d.getTime() <= Date.now()) return "The first picture is being taken now.";
        return `The first picture is taken ${isToday(d) ? "" : `on ${day(d)} `}at ${time.format(d)}.`;
      },
      off: "Timelapse is disabled.",
      full: {
        limit: "Storage is full, so no pictures are being taken.",
        disk: "The server's disk is nearly full, so no pictures are being taken.",
      },
      noneComing: "No pictures are being taken.",
      offlineSub: "The timelapse needs a connection.",
      broken: "Couldn't load this picture",
      retry: "Try again",
      partial: "Couldn't load all the pictures",
    },
  },
};
