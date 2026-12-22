/** Copy comes from the approved Costs mockups. Anything with example data there is a function here. */
export const costs = {
  costs: {
    title: "Costs",
    spent: "Spent",
    grown: "Grown",
    /** "This month · November" */
    rangeTitle: (range: string, detail: string) => `${range} · ${detail}`,
    boughtElectricity: (bought: string, electricity: string) => `Bought ${bought} · Electricity ${electricity}`,
    whereItWent: "Where it went",
    byKind: "By kind",
    byRoom: "By room",
    noRoom: "No room",
    kinds: {
      plants_seeds: "Plants & seeds",
      shelf: "Shelf",
      equipment: "Equipment",
      other: "Other",
      electricity: "Electricity",
    },
    electricity: "Electricity",
    /** "40,4 kWh · 1,10 zł/kWh" */
    kwhAt: (kwh: string, price: string) => `${kwh} kWh · ${price}/kWh`,
    /** "Grow tent · 45 W × 16 h" */
    equipmentLine: (room: string, watts: number, hours: number) => `${room} · ${watts} W × ${hours} h`,
    notCounted: (name: string, why: string) => `Not counted: ${name} (${why}).`,
    why: { watts: "watts missing", hours: "hours missing", metered: "metered" },
    /** The link beside "Not counted", by what is missing. */
    fix: { watts: "Add watts", hours: "Add hours", metered: "Open the room" },
    /** Wide totals: "at 1,10 zł/kWh" under the kWh figure. */
    atPrice: (price: string) => `at ${price}/kWh`,
    kwhOnly: (kwh: string) => `${kwh} kWh`,
    setKwhPrice: "Set a price per kWh",
    nothingBought: "Nothing bought in this time.",
    back: "Today",
    /** "120 g · 3 pieces" */
    grownParts: (grams: number, pieces: number) =>
      [grams > 0 ? `${grams} g` : "", pieces > 0 ? `${pieces} ${pieces === 1 ? "piece" : "pieces"}` : ""]
        .filter(Boolean)
        .join(" · "),
    /** Costs for one room or system. */
    place: {
      clear: (name: string) => `Clear ${name}`,
      ofAllRooms: (amount: string) => `of ${amount} in all rooms`,
      notInRoomShort: (amount: string) => `not in any room: ${amount}`,
      /** `when`: "this month" or "in this time". */
      notInRoom: (when: string, amount: string) =>
        `Not in any room ${when}: ${amount}, things on the shelf and general costs.`,
      thisMonth: "this month",
      inThisTime: "in this time",
      showAll: "Show all rooms",
      todaysRooms: "Systems and equipment count in the room they're in today, also for past months.",
      /** "of 48,00 zł", under a room's part of a purchase. */
      ofWhole: (amount: string) => `of ${amount}`,
      nothing: (name: string) => `Nothing spent in ${name} in this time.`,
      nothingSub: "Nothing bought for it, and no equipment with watts and hours in it.",
      gone: { room: "That room isn't there any more.", system: "That system isn't there any more." },
      costToRun: "Cost to run",
      inRoom: (room: string) => `in ${room}`,
      notSpent: "counted as it is used, so not part of Spent",
      asUsedTitle: "Counted as it is used.",
      asUsed:
        "A bottle of feed adds its share each time you use it, not on the day you paid. So this is not part of Spent, and systems don't add up to their room.",
      /** `amount` null: all of it. */
      onItsPlants: (amount: string | null, plants: number) =>
        `${amount ?? "All"} of it is on its ${plants} ${plants === 1 ? "plant" : "plants"}.`,
      grownBy: "by plants while they stood in it",
      itsShare: "its share",
      itsShareAt: (price: string) => `its share · at ${price}/kWh`,
      alsoLights: (names: string) => `Its share: also lights ${names}`,
      alsoServes: (names: string) => `Its share: also serves ${names}`,
      onlyThis: "Only this system",
      used: "Used on it",
      uses: (n: number) => `${n} ${n === 1 ? "use" : "uses"}`,
      boughtOn: (day: string) => `Bought ${day}`,
      listedElsewhere: "Purchases are listed for rooms and the whole home.",
      see: (room: string) => `See ${room}`,
      nothingCounted: (name: string) => `Nothing counted for ${name} in this time.`,
      nothingCountedSub: "Nothing used on it or bought for it, and no equipment with watts and hours serving it.",
    },
    purchaseHead: { day: "Day", shop: "Shop", what: "What", amount: "Amount" },
    ranges: {
      this_month: "This month",
      last_month: "Last month",
      last_3_months: "Last 3 months",
      last_12_months: "Last 12 months",
      this_year: "This year",
      all: "All time",
      custom: "Custom…",
    },
    range: { show: "Show", from: "From", to: "To" },
    purchases: {
      title: "Purchases",
      add: "Add purchase",
      one: "Purchase",
      save: "Save",
      day: "Day",
      shop: "Shop",
      receipt: "Receipt",
      addPhoto: "+ Photo",
      whatYouBought: "What you bought",
      what: "What",
      amount: "Amount",
      its: "It's",
      addLine: "+ Add a line",
      removeLine: "Remove line",
      done: "Done",
      total: "Total",
      totalIs: (total: string) => `Total ${total}`,
      note: "Note",
      noteHint: "",
      oneLineHint:
        "Only know the total? One line is enough. Each line can be for plants or places, go on the shelf, or stay general.",
      line: "Line",
      /** "14 Nov · 6 lines · Monstera A, B, C · Shelf" */
      listLine: (day: string, rest: string) => `${day} · ${rest}`,
      lines: (n: number) => `${n} ${n === 1 ? "line" : "lines"}`,
      /** Where a purchase's lines went: "Monstera A, B, C · Shelf · General", "3 seed packets". */
      packets: (n: number) => `${n} seed ${n === 1 ? "packet" : "packets"}`,
      whereShelf: "Shelf",
      whereEquipment: "Equipment",
      whereGeneral: "General",
      withReceipt: "· receipt",
      for: {
        targets: "For plants or places",
        shelf: "For the shelf",
        packet: "A seed packet",
        equipment: "Equipment",
        plant: "A plant",
        general: "General",
      },
      /** "For Monstera A, B, C · 2 : 1 : 1" */
      forTargets: (names: string, how: string) => `For ${names} · ${how}`,
      general: "General",
      shelfLine: (name: string, bag: string) => `Shelf: ${name} · ${bag}`,
      whoFor: (what: string) => `${what} · who it was for`,
      split: "Split",
      splits: { even: "Even", percent: "Percent", amount: "Amount", ratio: "Ratio" },
      splitsShort: { even: "Even", percent: "%", amount: "Amount", ratio: "Ratio" },
      addTarget: "+ Plant, system, room or batch",
      /** "Ratio 2 : 1 : 1. Percent has to make 100 %, amounts have to make 54,00 zł." */
      splitHint: (ratio: string, total: string) =>
        `Ratio ${ratio}. Percent has to make 100 %, amounts have to make ${total}.`,
      /** The "how" in "For Monstera A, B, C · even". */
      evenShort: "even",
      pickTarget: "Plant, system, room or batch",
      find: "Find",
      nothingToPick: "Nothing to pick here yet.",
      groups: { plant: "Plants", system: "Systems", vessel: "Vessels", room: "Rooms", batch: "Seed batches" },
      /** Batch names: "Basil · Genovese · sown 12 Aug". */
      batchName: (name: string, sown: string) => `${name} · sown ${sown}`,
      share: (name: string) => `${name} share`,
      removeTarget: (name: string) => `Remove ${name}`,
      needsTarget: "Add at least one plant, system, room or batch.",
      howMany: "How many",
      /** "1 bag", "2 bottles", "3 packs" (the word from containerWord: the product's role, else its unit). */
      container: (n: number, word: "bottle" | "bag" | "pack") => `${n} ${word}${n === 1 ? "" : "s"}`,
      /** The wide table's tag, without "For": "Monstera A, B, C · 2 : 1 : 1". */
      targetsTag: (names: string, how: string) => `${names} · ${how}`,
      unfinished: "Not finished yet",
      change: "Change",
      pick: { packet: "Seed packet", equipment: "Equipment", plant: "Plant" },
      choose: "Choose…",
      addReceipt: "Add a receipt photo",
      openReceipt: "Open the receipt",
      removeReceipt: "Remove receipt",
      removeReceiptAsk: "Remove this receipt photo? It can't be undone.",
      receiptUploading: "Uploading the receipt…",
      delete: "Delete purchase",
      deleteAsk: "Delete this purchase? Its lines and receipts go too.",
      deleteConfirm: "Delete",
    },
    money: {
      title: "Money",
      since: (day: string) => `since ${day}`,
      cost: "Cost",
      gaveBack: "Gave back",
      whereItsCostCameFrom: "Where its cost came from",
      parts: { electricity: "Electricity", shelf: "Shelf", seeds: "Seeds", bought: "Bought" },
      /** "LED panel, air pump · its share of tote A" */
      itsShare: (what: string, of: string) => `${what} · its share of ${of}`,
      /** "Batch 12 Aug · 1 of 2 plants that made it" */
      batchShare: (batch: string, n: number, of: number) => `${batch} · ${n} of ${of} plants that made it`,
      /** "Behind on rent · 44 %" */
      tierPct: (tier: string, pct: number) => `${tier} · ${pct} %`,
      thisMonth: "This month",
      sinceItStarted: "Since it started",
      /** "4 plants", "1 batch", "2 plants and 1 batch" */
      onIts: (plants: number, batches: number) =>
        [
          plants > 0 ? `${plants} ${plants === 1 ? "plant" : "plants"}` : "",
          batches > 0 ? `${batches} ${batches === 1 ? "batch" : "batches"}` : "",
        ]
          .filter(Boolean)
          .join(" and "),
      /** "All of it is on its 4 plants." */
      allOfIt: (onIts: string) => `All of it is on its ${onIts}.`,
      /** "4,13 zł of it on its 2 plants." */
      someOfIt: (amount: string, onIts: string) => `${amount} of it on its ${onIts}.`,
      /** "Electricity 12,36 zł · Shelf 1,77 zł this month." */
      partsThisMonth: (parts: string) => `${parts} this month.`,
      /** The wide plant panel's heading. */
      moneySoFar: "Money so far",
      paidBack: (pct: number) => `Paid back ${pct} percent`,
      /** "180 g at 40 zł/kg" */
      harvestsAt: (grams: number, price: string | null) => (price ? `${grams} g at ${price}/kg` : `${grams} g`),
      /** "20 Nov · 50 g" */
      harvestRow: (day: string, amount: string) => `${day} · ${amount}`,
      pieces: (n: number) => `${n} ${n === 1 ? "piece" : "pieces"}`,
      /** "Part A, Part B, pH down +2 more" */
      names: (names: readonly string[], more: number) => `${names.join(", ")}${more > 0 ? ` +${more} more` : ""}`,
      /** "Batch 12 Aug" (phone, then batchShare); "batch 12 Aug, 1 of 2 plants" (wide). */
      batch: (day: string) => `Batch ${day}`,
      batchShort: (day: string, n: number, of: number) =>
        of >= 1 ? `batch ${day}, ${n} of ${of} plants` : `batch ${day}`,
      /** On a plant's history, care logged on its system or vessel: "· its share". */
      itsShareTag: "its share",
      seeInCosts: "See in Costs",
      /** On a vessel's card, which has no Costs of its own. */
      seeRoomInCosts: (room: string) => `See ${room} in Costs`,
      change: "Change",
      /** "10,30 zł this month" beside a piece of equipment. */
      thisMonthSuffix: (amount: string) => `${amount} this month`,
    },
    harvests: {
      /** "Valued at 40 zł/kg (basil, average price)." */
      valuedAt: (price: string, species: string) => `Valued at ${price}/kg (${species}, average price).`,
      value: "Value",
      change: "Change",
      noValue: "No value",
      ownFigure: "Your own figure",
      emptyUsesAverage: "Leave it empty to use the average price.",
    },
    price: {
      its: "Its price",
      none: "No price",
      type: "Type a price",
      unopened: "The next one you bought, not opened yet",
      addsPurchase: "Adds a purchase for it",
      freeUses: "Uses from it cost nothing",
      /** "Each use of this bottle costs its share: 40 ml of 5 L = 0,71 zł." (bag, pack by the product) */
      eachUse: (word: string, use: string, size: string, cost: string) =>
        `Each use of this ${word} costs its share: ${use} of ${size} = ${cost}.`,
      /** The product page: "Its price 89,00 zł · Grow shop, 9 Nov", or "No price". */
      onShelf: (amount: string, from: string) => `${amount} · ${from}`,
      /** The sheet for the one on the shelf: "This bottle's price". */
      thisOne: (word: string) => `This ${word}'s price`,
      /** The Price field on a packet, equipment and a bought plant. */
      label: "Price",
      typed: "Price",
      optional: "",
      bad: "That doesn't look like an amount.",
      notSaved: "Couldn't save the price",
      /** "Grow shop, 9 Nov" */
      fromLine: (shop: string | null, day: string) => (shop ? `${shop}, ${day}` : day),
    },
    settings: {
      currency: "Currency",
      currencyHint: "From your language at first. Changing it only changes the sign; amounts aren't converted.",
      electricity: "Electricity",
      perKwh: "Price per kWh",
      from: "From",
      before: (day: string) => `Before ${day}`,
      newPriceFrom: "New price from…",
      keepsOld: "Older months keep the price they had.",
      savePrice: "Save",
    },
    market: {
      average: "Average price",
      perKg: "Per kg",
      perPiece: "Per piece",
      /** "Values harvests from 1 Sep. A new price counts from the day you set it; older harvests keep theirs." */
      hint: (from: string) =>
        `Values harvests from ${from}. A new price counts from the day you set it; older harvests keep theirs.`,
      hintNew: "A new price counts from the day you set it; older harvests keep theirs.",
      /** "40,00 zł/kg · 1,50 zł/piece" */
      perKgShort: (price: string) => `${price}/kg`,
      perPieceShort: (price: string) => `${price}/piece`,
    },
    tiers: {
      freeloader: "Freeloader",
      behind: "Behind on rent",
      almost: "Almost paying rent",
      pays: "Pays its rent",
      landlord: "Landlord",
      good_looks: "Paid in good looks",
    },
  },
} as const;
