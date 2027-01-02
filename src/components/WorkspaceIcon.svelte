<script lang="ts">
  let {name,size=20}:{name:string;size?:number}=$props();
  // Presentation-only icon vocabulary. Navigation and role policy remain in workspaceNavigation.
  const shapes:Record<string,readonly string[]>={
    home:['M3 10l9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z'],
    sales:['M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z','M8 7h8M8 11h8M8 15h4'],
    exhibition:['M4 5h16a1 1 0 0 1 1 1v14H3V6a1 1 0 0 1 1-1z','M8 3v4m8-4v4M3 10h18M8 14h8M8 17h5'],
    customers:['M10 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M4 20v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3','M17 5a3 3 0 0 1 0 6m1 3a4 4 0 0 1 3 4v2'],
    orders:['M5 7h14l1.5 14h-17zM9 8V5a3 3 0 0 1 6 0v3'],
    whatsapp:['M21 11.5a9 9 0 0 1-9 9 9 9 0 0 1-4-.9L3 21l1.4-4.6A9 9 0 1 1 21 11.5z','M8 10h8m-8 4h5'],
    stock:['m3 7 9-4 9 4v11l-9 4-9-4zM3 7l9 4 9-4M12 11v11M8 5l9 4'],
    finance:['M5 5h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z','M3 10h18M16 15h2M7 15h3'],
    growth:['M4 19V5m0 14h16M7 15l5-5 3 3 5-6m-5 0h5v5'],
    settings:['M10 3h4l.6 2.5 2 .9 2.2-1.4 2 3.5-1.8 1.8v2.4l1.8 1.8-2 3.5-2.3-1.5-2 .9L14 20h-4l-.6-2.5-2-.9L5.2 18l-2-3.5L5 12.7v-2.4L3.2 8.5l2-3.5 2.3 1.4 2-.9z','M12 14.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6'],
    search:['M10 16.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13m5-1 5 5'],
    chevron:['m9 6 6 6-6 6'],
    collapse:['M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM9 4v16m-3-6 2-2-2-2'],
    menu:['M4 6h16M4 12h16M4 18h16'],
    calendar:['M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z','M8 3v4m8-4v4M4 10h16'],
    refresh:['M20 11a8 8 0 0 0-14-5l-2 3m0-5v5h5M4 13a8 8 0 0 0 14 5l2-3m0 5v-5h-5'],
    grid:['M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'],
    storefront:['M3 10h18l-2-6H5l-2 6zm1 0v10h16V10M9 20v-6h6v6'],
    account:['M4 5h16v14H4zM8 10a2 2 0 1 0 4 0 2 2 0 0 0-4 0M7 16v-1a3 3 0 0 1 6 0v1M15 10h3M15 14h3'],
    business:['M3 21V6h11v15M14 9h7v12M7 10h3M7 14h3M7 18h3M17 13h1M17 17h1'],
    plus:['M12 5v14M5 12h14'],
    more:['M5 12h.01M12 12h.01M19 12h.01']
  };
  const aliases:Record<string,string>={
    'Home & team':'home','Sales':'sales','Exhibition':'exhibition','Customers':'customers','Orders':'orders','WhatsApp':'whatsapp','Stock & supply':'stock','Finance':'finance','Growth & reports':'growth','Settings':'settings',
    '⌂':'home','▤':'sales','◇':'exhibition','◎':'customers','□':'orders','◉':'whatsapp','▦':'stock','₹':'finance','↗':'growth','⚙':'settings','⇢':'orders','▣':'finance',
    'customerLedger':'finance','fulfilment':'orders','inventory':'stock','whatsappInbox':'whatsapp','books':'finance'
  };
  const lines=$derived(shapes[aliases[name]??name]??shapes.grid);
</script>
<svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" stroke-width={name==='more'?2.8:1.75} stroke-linecap="round" stroke-linejoin="round" focusable="false" aria-hidden="true">
  {#each lines as d}<path {d}/>{/each}
</svg>
