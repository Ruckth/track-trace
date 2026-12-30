import type { Id } from "../../convex/_generated/dataModel";
import type { Ticket, TicketTag } from "../../src/lib/types";
import { useState } from "react";
import { mount } from "./mount";
import { LanguageProvider, useI18n } from "../../src/lib/i18n";
import { filterTickets } from "../../src/lib/ticket-explorer";
import { createFilterQuery, createFilterRule } from "../../src/components/reui/filters/filters-query";
import { TicketExplorer, TicketFilterFields, useTicketFilterRules } from "../../src/components/ticket-explorer";
import { TicketFilterPopover } from "../../src/components/ticket-filter-popover";
import { Segmented } from "../../src/components/ui/segmented";
import { useExplorerCopy } from "../../src/lib/explorer-copy";
import { BOARD_COLUMNS } from "../../src/lib/kanban-board";
import { sortTickets, type ExplorerSort } from "../../src/lib/ticket-explorer";
import "../../src/index.css";
const tags: TicketTag[] = [{_id:"a" as Id<"ticketTags">, name:"Printer", color:"blue"},{_id:"b" as Id<"ticketTags">,name:"Payment",color:"red"}];
const initial: Ticket[] = Array.from({length:55}, (_,i)=>({_id:String(i) as Id<"tickets">,_creationTime:i,projectId:"project" as Id<"projects">,projectKey:"POS",version:0,lifecycle:"active" as const,annotations:[],origin:"staff" as const,hasCustomerOwner:false,ticketNumber:i+1,urgencyScore:i%4 === 0 ? undefined : (i%100)+1,title:`Ticket ${i+1} — ${i%2 ? "Payment" : "Printer"}`,description:"Sample",media:[],tags:[tags[i%2]],tagIds:[tags[i%2]._id],status:i%3 ? "new" : "done",createdAt:new Date(2026,8,15,12).getTime()+i*86400000,updatedAt:new Date(2026,8,16,12).getTime()+i*86400000,...(i===54 ? {archivedAt:Date.now(),lifecycle:"archived" as const}: {})}));
const partialLane = new URLSearchParams(location.search).has("partial");
const laneItems: Ticket[] = Array.from({ length: 80 }, (_, index) => ({
  ...initial[0], _id: String(index) as Id<"tickets">, ticketNumber: index + 1,
  status: "new", title: `Printer ${index + 1}`, urgencyScore: index % 10 === 0 ? 51 : 50,
}));
const statuses = ["new", "acknowledged", "in_progress", "waiting", "done"] as const;
const exhausted = { status: "Exhausted", loadMore() {} };
const pages = Object.fromEntries(statuses.map(status => [status, exhausted])) as Record<typeof statuses[number], typeof exhausted>;
const highOrCritical = createFilterRule({ id: "high-or-critical", path: ["urgencyScore"], operator: "between", value: [51, 100] });

/** Passes TicketExplorer what the staff workspace passes it, and does the server's part: filtering, sorting and paging. */
function Harness() {
  const {language,setLanguage}=useI18n();const c=useExplorerCopy();const [items,setItems]=useState(partialLane ? laneItems : initial);const [search,setSearch]=useState("");const [archive,setArchive]=useState(false);const [selected,setSelected]=useState("");
  const [laneLimit, setLaneLimit] = useState(partialLane ? 20 : Infinity);
  const [chosenView, setView] = useState<"board" | "table">("board");
  const [lane, setLane] = useState<typeof statuses[number]>();
  const [sort, setSort] = useState<ExplorerSort>({ field: "createdAt", direction: "desc" });
  const rules = useTicketFilterRules("project");
  const view = archive ? "table" : chosenView;
  const summaries = items.map(item => ({ ...item, urgencyScore: item.urgencyScore, excerpt: item.description, mediaCount: item.media.length, annotationCount: item.annotations.length, archivedAt: item.archivedAt }));
  const listed = summaries.filter(item => item.lifecycle === (archive ? "archived" : "active"));
  const applied = createFilterQuery(rules.highUrgency ? [rules.query, highOrCritical] : [rules.query]);
  // A search returns its best 50 matches; a list reads a page further down each time.
  const matched = filterTickets(search ? filterTickets(listed, search, createFilterQuery()) : listed.slice(0, laneLimit), "", applied);
  const rows = search ? matched.slice(0, 50) : view === "table" ? sortTickets(matched, sort, tags, language) : matched;
  const hasMore = !search && listed.length > laneLimit;
  const loadMore = () => setLaneLimit(limit => limit + 20);
  const testPages = hasMore ? { ...pages, new: { status: "CanLoadMore", loadMore } } : pages;
  const totals = Object.fromEntries(statuses.map(status => [status, summaries.filter(item => item.lifecycle === "active" && item.status === status).length]));
  return <main className="mx-auto max-w-7xl p-4"><div className="mb-4 flex flex-wrap gap-3"><button onClick={()=>setLanguage(language === "en" ? "th" : "en")}>Language</button><input aria-label="Search" className="border" value={search} onChange={e=>setSearch(e.target.value)}/><button onClick={()=>setArchive(!archive)}>Archives</button><button onClick={()=>setItems(items.slice(0,5))}>Shrink</button></div><output>{selected}</output>
    <div className="mb-2 flex flex-wrap items-center gap-1.5">
      <TicketFilterPopover activeCount={rules.count} onClear={rules.reset}><TicketFilterFields rules={rules} tags={tags} /></TicketFilterPopover>
      <Segmented label={c.view} value={chosenView} onChange={setView} options={[{ value: "board", label: c.board }, { value: "table", label: c.table }]} />
    </div>
    <TicketExplorer projectId={initial[0].projectId} items={archive ? [] : rows} archivedItems={archive ? rows : []} tags={tags} search={search} showArchived={archive} filters={rules}
      totals={totals} pages={testPages} loading={false} searchHasMore={Boolean(search) && matched.length > 50} archiveSearchHasMore={Boolean(search) && matched.length > 50}
      onSelect={id=>setSelected(id)} onRestore={id=>setItems(items.map(item=>item._id===id ? {...item,archivedAt:undefined,lifecycle:"active"}:item))} onMove={async(current,status)=>{setItems(items.map(item=>item._id===current._id ? {...item,status,version:item.version+1}:item));return current.version+1;}}
      workspace={{ view, lane, laneSort: "newest", onLaneChange: setLane, ticketOpen: false, visibleStatuses: BOARD_COLUMNS, selectedId: null, orderKey: archive ? "archive" : "active", onOrder: () => {},
        onFocusFirst: () => {}, hasMore, loadingMore: false, loadMore, busy: new Set(), filterCount: rules.count, onClearFilters: rules.reset, onClearSearch: () => setSearch(""), noTickets: items.length === 0,
        onArrivalsAfter: () => {}, sort, onSort: setSort, firstSteps: null }} /></main>;
}
mount(<LanguageProvider><Harness/></LanguageProvider>);
