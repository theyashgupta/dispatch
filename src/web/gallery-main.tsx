import type { CodexAccount } from "../shared/types.js";
import { CodexAccountRow } from "@/modules/accounts/components/CodexAccountRow";
import { AccountRow } from "@/modules/accounts/components/AccountRow";
import { DEFAULT_USAGE_THRESHOLDS } from "../shared/usage-thresholds.js";
import { StartDialog } from "@/modules/card-actions/components/StartDialog";
import {
  reviewLimitNotice,
  startAccountChoice,
} from "@/modules/card-actions/domain/account-choice";
import { PrReviewModelFields } from "@/modules/pull-requests/components/PrReviewModelFields";
import type { ReviewRun } from "../shared/pr-review.js";
import {
  THREAD_VERDICTS,
  reReviewApproveBlock,
  type ReReviewThread,
} from "../shared/pr-re-review.js";
import { PrReReviewResult } from "@/modules/pull-requests/components/PrReReviewResult";
import { PrReviewRunning } from "@/modules/pull-requests/components/PrReviewRunning";
import { PrReviewConfirm } from "@/modules/pull-requests/components/PrReviewConfirm";
import { PrFindingTable } from "@/modules/pull-requests/components/PrFindingTable";
import { PrReviewContext } from "@/modules/pull-requests/components/PrReviewContext";
import {
  passState,
  withDecision,
  passTally,
} from "@/modules/pull-requests/domain/pr-review-pass";
import {
  replyPlan,
  summaryText,
  reReviewLabel,
  type Draft,
} from "@/modules/pull-requests/domain/pr-re-review";
import { reviewFailureText } from "@/modules/pull-requests/domain/pr-error-copy";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { ChatHome } from "@/modules/chats/components/ChatHome";
import { ChatHeader } from "@/modules/chats/components/ChatHeader";
import { ChatFolderControl } from "@/modules/chats/components/ChatFolderControl";
import { ChatDeleteDialog } from "@/modules/chats/components/ChatDeleteDialog";
import {
  folderWorktree,
  type WorktreeCheck,
} from "@/modules/chats/domain/chat-worktree";
import { ChatToolDetail } from "@/components/chat/ChatToolRow";
import { Markdown } from "@/components/markdown/Markdown";
import { ChatRequestCard } from "@/components/chat/ChatRequestCard";
import { ChatResolvedCard } from "@/components/chat/ChatResolvedCard";
import { EMPTY_DRAFT } from "../shared/question-steps.js";
import { SessionChat } from "@/components/chat/SessionChat";
import type { ActivityItem } from "../shared/session-activity.js";
import type { StreamRequest } from "../shared/stream-session.js";
import type { SessionChatStream } from "../shared/stream-chat.js";
import type { ChatEvent } from "../shared/transcript-events.js";
import type { QueueRow } from "../shared/chat-queue.js";
import { ChatMessageList } from "@/components/chat/ChatMessageList";
import { ChatEventRow } from "@/components/chat/ChatEventRow";
import { QueuedMessages } from "@/components/chat/QueuedMessages";
import { ChatComposer } from "@/components/chat/ChatComposer";
import { useCssVars } from "@/components/ui/hooks/use-css-vars";
import { DEFAULT_MODEL_LABEL } from "../shared/composer-model.js";
import { StaleTabBar } from "@/modules/shell/components/StaleTabBar";
import { UpdateBanner } from "@/modules/shell/components/UpdateBanner";
import { UpdatesSection } from "@/modules/settings/components/UpdatesSection";
import { RestartNotice } from "@/modules/detail/components/RestartNotice";
import { PROCESS_FEATURES } from "../shared/server-version.js";
import type { UpdateStatus } from "../shared/types.js";
import { DEFAULT_BOARD_KEY } from "../shared/board-key.js";
import { StrictMode, useEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";
import "./styles/tokens.css";
import "./styles/globals.css";
import "./styles/gallery.css";
import type { Card as BoardCard } from "../shared/types.js";
import type { CardSearchResult } from "../shared/search.js";
import { SessionLamp } from "@/components/badges/SessionLamp";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { Label } from "@/components/ui/label";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Progress } from "@/components/ui/progress";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { Toaster } from "@/components/ui/sonner";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { CardView } from "@/modules/board/components/CardView";
import { ColumnHeader } from "@/modules/board/components/ColumnHeader";
import { ColumnResizeHandle } from "@/modules/board/components/ColumnResizeHandle";
import { EmptyState } from "@/modules/board/components/EmptyState";
import { FailedMoveAlert } from "@/modules/board/components/FailedMoveAlert";
import { GroupPrRow } from "@/modules/board/components/GroupPrRow";
import { SearchField } from "@/modules/board/components/SearchField";
import { SelectionBar } from "@/modules/board/components/SelectionBar";
import { StatusPillSwitcher } from "@/modules/board/components/StatusPillSwitcher";

type Theme = "dark" | "light";

const BUTTON_VARIANTS = [
  "primary",
  "secondary",
  "ghost",
  "danger",
  "link",
] as const;

const BUTTON_SIZES = ["sm", "md", "icon-sm", "icon-md", "wrap"] as const;

const BADGE_TONES = [
  "neutral",
  "accent",
  "success",
  "warning",
  "danger",
] as const;

const ROWS = Array.from({ length: 24 }, (_, index) => `Row ${index + 1}`);

function boardCard(overrides: Partial<BoardCard>): BoardCard {
  return {
    id: "gallery-todo",
    boardKey: DEFAULT_BOARD_KEY,
    issueId: "gallery-todo",
    identifier: "G13-1",
    title: "Plain ticket with a title long enough to wrap onto two lines",
    description: null,
    priority: 2,
    column: "todo",
    updatedAt: "2026-10-06T09:00:00.000Z",
    source: "linear",
    ...overrides,
  };
}

const TODO_CARD = boardCard({});
const PROGRESS_CARD = boardCard({
  id: "gallery-progress",
  issueId: "gallery-progress",
  identifier: "G13-2",
  column: "in_progress",
});
const ATTENTION_CARD = boardCard({
  id: "gallery-attention",
  issueId: "gallery-attention",
  identifier: "G13-3",
  column: "in_review",
  startError: {
    step: "creating worktrees",
    stderr: "fatal: not a git repository",
  },
});
const DONE_CARD = boardCard({
  id: "gallery-done",
  issueId: "gallery-done",
  identifier: "G13-4",
  column: "done",
});
const GROUP_CARD = boardCard({
  id: "gallery-group",
  issueId: "gallery-group",
  identifier: "GROUP-1",
  source: "group",
  column: "in_progress",
  prs: [
    {
      number: 12,
      url: "https://example.com/pull/12",
      title: "Board components",
      state: "open",
      isDraft: false,
      ci: "pass",
      repo: "dispatch",
    },
  ],
});
const SEARCH_RESULTS: CardSearchResult[] = [
  {
    id: "gallery-todo",
    identifier: "G13-1",
    title: "Plain ticket",
    column: "todo",
  },
  {
    id: "gallery-progress",
    identifier: "G13-2",
    title: "Running ticket",
    column: "in_progress",
  },
];

function noop(): void {
  return undefined;
}

function readInitialTheme(): Theme {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <h2 className="border-b border-border pb-2 text-base font-semibold">
        {title}
      </h2>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {children}
      </div>
    </section>
  );
}

function Demo({
  title,
  wide = false,
  children,
}: {
  title: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card p-4 text-card-foreground ${wide ? "md:col-span-2 xl:col-span-3" : ""}`}
    >
      <h3 className="text-sm font-medium text-muted-foreground">{title}</h3>
      {children}
    </div>
  );
}

const galleryRepo = "/workspace/app";
const galleryNotes = "/workspace/notes";
const galleryBranch = "chat/ab12cd34";
const galleryTree = "/data/chats/ab12cd34-9876-4321-8111-0123456789ab/app";
const galleryChecks: [string, WorktreeCheck][] = [
  ["Clean", { state: "clean", changed: 0 }],
  ["Clean with 2 ignored items", { state: "clean", changed: 0, ignored: 2 }],
  ["1 changed file", { state: "dirty", changed: 1 }],
  ["3 changed files", { state: "dirty", changed: 3 }],
  ["500 changed files", { state: "dirty", changed: 500 }],
  ["Unknown", { state: "unknown", changed: 0 }],
  ["Missing", { state: "missing", changed: 0 }],
  ["Loading", "loading"],
  ["Error", "error"],
];

function WorktreeGallery() {
  const [folder, setFolder] = useState<string | null>(galleryRepo);
  const [selected, setSelected] = useState<string | null>(galleryRepo);
  const [check, setCheck] = useState<WorktreeCheck | null>(null);
  const { option, note } = folderWorktree(
    folder,
    { repository: folder === galleryRepo, base: "main" },
    selected,
  );
  const pick = (next: string | null) => {
    setFolder(next);
    setSelected(null);
  };
  const close = () => setCheck(null);
  const header = {
    title: "Check the share link expiry",
    permission: "Ask before edits",
    pinned: false,
    renaming: false,
    onRename: noop,
    onSaveTitle: noop,
    onCancelRename: noop,
    onTogglePin: noop,
    onMakeTicket: noop,
    onDelete: () => setCheck({ state: "clean", changed: 0 }),
    links: [],
    onOpenLink: noop,
    onNewChat: noop,
    onClearContext: noop,
    clearDisabledReason: null,
  };
  return (
    <Section title="Chat worktrees">
      <Demo title="Start a chat" wide>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => pick(null)}>
            Scratch
          </Button>
          <Button variant="secondary" onClick={() => pick(galleryNotes)}>
            Outside a repository
          </Button>
          <Button variant="secondary" onClick={() => pick(galleryRepo)}>
            Repository
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              setFolder(galleryRepo);
              setSelected(galleryRepo);
            }}
          >
            New worktree
          </Button>
        </div>
        <ChatHome
          note={note}
          composer={
            <ChatComposer
              state={{ enabled: true }}
              pending={false}
              feedback={null}
              onSend={() => Promise.resolve(false)}
              controls={
                <ChatFolderControl
                  folder={folder}
                  option={option}
                  workspaces={[galleryRepo, galleryNotes]}
                  recent={[]}
                  onPick={pick}
                  onBrowse={noop}
                  onWorktree={(on) => setSelected(on ? folder : null)}
                />
              }
            />
          }
        />
      </Demo>
      <Demo title="Chat headers" wide>
        <ChatHeader {...header} folder={galleryRepo} />
        <ChatHeader {...header} folder={galleryTree} branch={galleryBranch} />
        {["w-80", "w-97.5"].map((width, index) => (
          <div key={width} className={`max-w-full ${width}`}>
            <p className="text-xs text-muted-foreground">
              {index === 0 ? "320 px" : "390 px"}
            </p>
            <ChatHeader
              {...header}
              branch={`chat/${"x".repeat(195)}`}
              folder={galleryTree + "/long-folder-name".repeat(8)}
            />
          </div>
        ))}
      </Demo>
      <Demo title="Delete a worktree chat" wide>
        <div className="flex flex-wrap gap-2">
          {galleryChecks.map(([name, status]) => (
            <Button
              key={name}
              variant="secondary"
              onClick={() => setCheck(status)}
            >
              {name}
            </Button>
          ))}
        </div>
        {check && (
          <ChatDeleteDialog
            chat={{
              title: header.title,
              folder: galleryTree,
              worktree: { repo: galleryRepo, branch: galleryBranch },
              scratch: false,
              files: null,
              mark: null,
            }}
            status={check}
            pending={false}
            confirmDisabled={false}
            error={null}
            onClose={close}
            onDelete={close}
          />
        )}
      </Demo>
    </Section>
  );
}

function Gallery() {
  const [theme, setTheme] = useState<Theme>(readInitialTheme);

  function changeTheme(checked: boolean) {
    const next: Theme = checked ? "dark" : "light";
    setTheme(next);
    document.documentElement.setAttribute("data-theme", next);
    document
      .querySelector('meta[name="color-scheme"]')
      ?.setAttribute("content", next);
    try {
      localStorage.setItem("dsp.theme", next);
    } catch (error) {
      void error;
    }
  }

  return (
    <TooltipProvider>
      <main className="mx-auto flex w-full max-w-7xl flex-col gap-8 bg-background p-4 text-foreground md:p-8">
        <header className="flex items-center justify-between gap-4">
          <h1 className="text-lg font-semibold">UI Gallery</h1>
          <div className="flex items-center gap-2">
            <Label htmlFor="gallery-theme" className="text-muted-foreground">
              Dark theme
            </Label>
            <Switch
              id="gallery-theme"
              checked={theme === "dark"}
              onCheckedChange={changeTheme}
            />
          </div>
        </header>

        <Section title="Actions">
          <Demo title="Button variants" wide>
            <div className="flex flex-wrap gap-2">
              {BUTTON_VARIANTS.map((variant) => (
                <Button key={variant} variant={variant}>
                  {variant}
                </Button>
              ))}
            </div>
          </Demo>
          <Demo title="Button sizes" wide>
            <div className="flex flex-wrap items-center gap-2">
              {BUTTON_SIZES.map((size) => (
                <Button key={size} size={size} variant="secondary">
                  {size.startsWith("icon") ? "+" : size}
                </Button>
              ))}
            </div>
          </Demo>
          <Demo title="Toggle">
            <div className="flex gap-2">
              <Toggle aria-label="Bold">Bold</Toggle>
              <Toggle aria-label="Italic" variant="segmented">
                Italic
              </Toggle>
            </div>
          </Demo>
          <Demo title="ToggleGroup">
            <ToggleGroup type="single" variant="segmented" defaultValue="left">
              <ToggleGroupItem value="left">Left</ToggleGroupItem>
              <ToggleGroupItem value="center">Center</ToggleGroupItem>
              <ToggleGroupItem value="right">Right</ToggleGroupItem>
            </ToggleGroup>
          </Demo>
          <Demo title="Kbd">
            <KbdGroup>
              <Kbd>Ctrl</Kbd>
              <Kbd>K</Kbd>
            </KbdGroup>
          </Demo>
        </Section>

        <Section title="Forms">
          <Demo title="Label and Input">
            <div className="flex flex-col gap-2">
              <Label htmlFor="gallery-name">Name</Label>
              <Input id="gallery-name" placeholder="Ada Lovelace" />
              <Input
                aria-label="Surface input"
                variant="surface"
                placeholder="Surface variant"
              />
            </div>
          </Demo>
          <Demo title="Textarea">
            <div className="flex flex-col gap-2">
              <Textarea aria-label="Notes" placeholder="Write a note" />
              <Textarea
                aria-label="Surface notes"
                variant="surface"
                placeholder="Surface variant"
              />
              <div className="rounded-lg border border-border bg-card has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-ring">
                <Textarea
                  aria-label="Bare notes"
                  variant="bare"
                  placeholder="Bare variant, its card shows focus"
                />
              </div>
            </div>
          </Demo>
          <Demo title="Field">
            <Field>
              <FieldLabel htmlFor="gallery-email">Email</FieldLabel>
              <Input id="gallery-email" type="email" placeholder="a@b.co" />
              <FieldDescription>We never share your address.</FieldDescription>
            </Field>
          </Demo>
          <Demo title="Checkbox">
            <div className="flex items-center gap-2">
              <Checkbox id="gallery-terms" />
              <Label htmlFor="gallery-terms">Accept terms</Label>
            </div>
          </Demo>
          <Demo title="RadioGroup">
            <RadioGroup aria-label="Folder choice" defaultValue="current">
              <Label className="min-h-6">
                <RadioGroupItem value="current" />
                Current folder
              </Label>
              <Label className="min-h-6">
                <RadioGroupItem value="new" />
                New worktree
              </Label>
              <Label className="min-h-6">
                <RadioGroupItem value="disabled" disabled />
                Unavailable
              </Label>
            </RadioGroup>
          </Demo>
          <Demo title="Switch">
            <div className="flex items-center gap-2">
              <Switch id="gallery-alerts" />
              <Label htmlFor="gallery-alerts">Alerts</Label>
            </div>
          </Demo>
          <Demo title="Select">
            <Select defaultValue="apple">
              <SelectTrigger aria-label="Fruit" className="w-full">
                <SelectValue placeholder="Pick a fruit" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="apple">Apple</SelectItem>
                <SelectItem value="banana">Banana</SelectItem>
                <SelectItem value="cherry">Cherry</SelectItem>
              </SelectContent>
            </Select>
            <Select defaultValue="apple">
              <SelectTrigger
                aria-label="Surface fruit"
                variant="surface"
                className="w-full"
              >
                <SelectValue placeholder="Pick a fruit" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="apple">Apple</SelectItem>
              </SelectContent>
            </Select>
          </Demo>
        </Section>

        <Section title="Feedback">
          <Demo title="Alert">
            <div className="flex flex-col gap-2">
              <Alert>
                <AlertTitle>Default</AlertTitle>
                <AlertDescription>A neutral message.</AlertDescription>
              </Alert>
              <Alert variant="muted">
                <AlertTitle>Muted</AlertTitle>
                <AlertDescription>A quiet message.</AlertDescription>
              </Alert>
              <Alert variant="destructive">
                <AlertTitle>Destructive</AlertTitle>
                <AlertDescription>Something failed.</AlertDescription>
              </Alert>
            </div>
          </Demo>
          <Demo title="Avatar">
            <div className="flex items-center gap-2">
              <Avatar size="sm">
                <AvatarImage src="" alt="" />
                <AvatarFallback>MC</AvatarFallback>
              </Avatar>
              <Avatar>
                <AvatarFallback>AN</AvatarFallback>
              </Avatar>
            </div>
          </Demo>
          <Demo title="Badge tones">
            <div className="flex flex-wrap gap-2">
              {BADGE_TONES.map((tone) => (
                <Badge key={tone} tone={tone}>
                  {tone}
                </Badge>
              ))}
              <Badge tone="state" stateColor="var(--accent)">
                state
              </Badge>
            </div>
          </Demo>
          <Demo title="Session lamp">
            <div className="flex flex-wrap gap-4">
              <SessionLamp state="working" count={2} />
              <SessionLamp state="needs_input" />
              <SessionLamp state="roadmap_complete" />
              <SessionLamp state="api_error" />
            </div>
          </Demo>
          <Demo title="Progress">
            <Progress value={60} aria-label="Progress" />
          </Demo>
          <Demo title="Skeleton">
            <div className="flex flex-col gap-2">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          </Demo>
          <Demo title="Spinner">
            <Spinner />
          </Demo>
          <Demo title="Empty">
            <Empty>
              <EmptyHeader>
                <EmptyTitle>No results</EmptyTitle>
                <EmptyDescription>Try a different search.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="primary" size="md">
                  Reset
                </Button>
              </EmptyContent>
            </Empty>
          </Demo>
          <Demo title="Sonner">
            <Button
              variant="secondary"
              onClick={() =>
                toast("Saved", { action: { label: "Undo", onClick: () => {} } })
              }
            >
              Show toast
            </Button>
            <Toaster theme={theme} />
          </Demo>
        </Section>

        <Section title="Overlays">
          <Demo title="Dialog">
            <Dialog>
              <DialogTrigger asChild>
                <Button variant="secondary">Open dialog</Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Dialog title</DialogTitle>
                  <DialogDescription>Dialog description.</DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <DialogClose asChild>
                    <Button variant="primary">Close</Button>
                  </DialogClose>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </Demo>
          <Demo title="AlertDialog">
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="danger">Delete</Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Are you sure?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This action cannot be undone.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction variant="danger">Delete</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </Demo>
          <Demo title="Sheet">
            <Sheet>
              <SheetTrigger asChild>
                <Button variant="secondary">Open sheet</Button>
              </SheetTrigger>
              <SheetContent>
                <SheetHeader>
                  <SheetTitle>Sheet title</SheetTitle>
                  <SheetDescription>Sheet description.</SheetDescription>
                </SheetHeader>
              </SheetContent>
            </Sheet>
          </Demo>
          <Demo title="Popover">
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="secondary">Open popover</Button>
              </PopoverTrigger>
              <PopoverContent>
                <PopoverHeader>
                  <PopoverTitle>Popover title</PopoverTitle>
                  <PopoverDescription>Popover description.</PopoverDescription>
                </PopoverHeader>
              </PopoverContent>
            </Popover>
          </Demo>
          <Demo title="Tooltip">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="secondary">Hover me</Button>
              </TooltipTrigger>
              <TooltipContent>Tooltip text</TooltipContent>
            </Tooltip>
          </Demo>
          <Demo title="DropdownMenu">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="secondary">Open menu</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuLabel>Account</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem>Profile</DropdownMenuItem>
                <DropdownMenuItem>Settings</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </Demo>
          <Demo title="Command">
            <Command className="rounded-md border border-border">
              <CommandInput placeholder="Type a command" />
              <CommandList>
                <CommandGroup heading="Suggestions">
                  <CommandItem>
                    Calendar <CommandShortcut>C</CommandShortcut>
                  </CommandItem>
                  <CommandItem>Search</CommandItem>
                  <CommandItem>Settings</CommandItem>
                </CommandGroup>
              </CommandList>
            </Command>
          </Demo>
        </Section>

        <Section title="Layout and data">
          <Demo title="Card">
            <Card>
              <CardHeader>
                <CardTitle>Card title</CardTitle>
                <CardDescription>Card description.</CardDescription>
              </CardHeader>
              <CardContent>Card content.</CardContent>
              <CardFooter>
                <Button variant="primary" size="md">
                  Action
                </Button>
              </CardFooter>
            </Card>
          </Demo>
          <Demo title="Separator">
            <div className="flex flex-col gap-2">
              <span>Above</span>
              <Separator />
              <span>Below</span>
            </div>
          </Demo>
          <Demo title="ScrollArea">
            <ScrollArea className="h-40 rounded-md border border-border">
              <div className="flex flex-col gap-2 p-3">
                {ROWS.map((row) => (
                  <span key={row}>{row}</span>
                ))}
              </div>
            </ScrollArea>
          </Demo>
          <Demo title="Resizable" wide>
            <div className="overflow-x-auto">
              <div className="h-32 min-w-72 rounded-md border border-border">
                <ResizablePanelGroup orientation="horizontal">
                  <ResizablePanel defaultSize={50}>
                    <div className="p-3">One</div>
                  </ResizablePanel>
                  <ResizableHandle withHandle />
                  <ResizablePanel defaultSize={50}>
                    <div className="p-3">Two</div>
                  </ResizablePanel>
                </ResizablePanelGroup>
              </div>
            </div>
          </Demo>
          <Demo title="Tabs">
            <Tabs defaultValue="one">
              <TabsList>
                <TabsTrigger value="one">One</TabsTrigger>
                <TabsTrigger value="two">Two</TabsTrigger>
              </TabsList>
              <TabsContent value="one">First panel.</TabsContent>
              <TabsContent value="two">Second panel.</TabsContent>
            </Tabs>
          </Demo>
          <Demo title="Collapsible">
            <Collapsible>
              <CollapsibleTrigger asChild>
                <Button variant="secondary" size="md">
                  Toggle
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-2">
                Hidden content.
              </CollapsibleContent>
            </Collapsible>
          </Demo>
          <Demo title="Item">
            <Item variant="outline">
              <ItemContent>
                <ItemTitle>Item title</ItemTitle>
                <ItemDescription>Item description.</ItemDescription>
              </ItemContent>
            </Item>
            <Item selected>
              <ItemContent>
                <ItemTitle>Selected item</ItemTitle>
                <ItemDescription>Selected variant.</ItemDescription>
              </ItemContent>
            </Item>
          </Demo>
          <Demo title="Table" wide>
            <div className="overflow-x-auto">
              <Table>
                <TableCaption>Recent sessions</TableCaption>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Owner</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow>
                    <TableCell>alpha</TableCell>
                    <TableCell>Running</TableCell>
                    <TableCell>Ada</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell>beta</TableCell>
                    <TableCell>Stopped</TableCell>
                    <TableCell>Grace</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          </Demo>
          <Demo title="Pagination" wide>
            <div className="overflow-x-auto">
              <Pagination className="min-w-max">
                <PaginationContent>
                  <PaginationItem>
                    <PaginationPrevious href="#" />
                  </PaginationItem>
                  <PaginationItem>
                    <PaginationLink href="#">1</PaginationLink>
                  </PaginationItem>
                  <PaginationItem>
                    <PaginationLink href="#" isActive>
                      2
                    </PaginationLink>
                  </PaginationItem>
                  <PaginationItem>
                    <PaginationEllipsis />
                  </PaginationItem>
                  <PaginationItem>
                    <PaginationNext href="#" />
                  </PaginationItem>
                </PaginationContent>
              </Pagination>
            </div>
          </Demo>
        </Section>

        <Section title="Board">
          <Demo title="Card states" wide>
            <div id="gallery-board-cards" className="flex flex-wrap gap-4">
              <div data-gallery-card="rest" className="w-64">
                <CardView
                  card={TODO_CARD}
                  selected={false}
                  showDot={false}
                  showGone={false}
                  hover={false}
                  domProps={{ tabIndex: 0 }}
                />
              </div>
              <div data-gallery-card="restAttention" className="w-64">
                <CardView
                  card={ATTENTION_CARD}
                  selected={false}
                  showDot={false}
                  showGone={false}
                  hover={false}
                  domProps={{ tabIndex: 0 }}
                />
              </div>
              <div data-gallery-card="restCompactDone" className="w-64">
                <CardView
                  card={DONE_CARD}
                  selected={false}
                  showDot={false}
                  showGone={false}
                  hover={false}
                  domProps={{ tabIndex: 0 }}
                />
              </div>
              <div data-gallery-card="hover" className="w-64">
                <CardView
                  card={TODO_CARD}
                  selected={false}
                  showDot={false}
                  showGone={false}
                  hover={true}
                  domProps={{ tabIndex: 0 }}
                />
              </div>
              <div data-gallery-card="hoverAttention" className="w-64">
                <CardView
                  card={ATTENTION_CARD}
                  selected={false}
                  showDot={false}
                  showGone={false}
                  hover={true}
                  domProps={{ tabIndex: 0 }}
                />
              </div>
              <div data-gallery-card="pressed" className="w-64">
                <CardView
                  card={TODO_CARD}
                  selected={false}
                  showDot={false}
                  showGone={false}
                  hover={false}
                  pressed
                  domProps={{ tabIndex: 0 }}
                />
              </div>
              <div data-gallery-card="pressedHover" className="w-64">
                <CardView
                  card={TODO_CARD}
                  selected={false}
                  showDot={false}
                  showGone={false}
                  hover={true}
                  pressed
                  domProps={{ tabIndex: 0 }}
                />
              </div>
              <div data-gallery-card="multiSelected" className="w-64">
                <CardView
                  card={TODO_CARD}
                  selected={false}
                  showDot={false}
                  showGone={false}
                  hover={false}
                  multiSelected
                  domProps={{ tabIndex: 0 }}
                />
              </div>
              <div data-gallery-card="multiSelectedHover" className="w-64">
                <CardView
                  card={TODO_CARD}
                  selected={false}
                  showDot={false}
                  showGone={false}
                  hover={true}
                  multiSelected
                  domProps={{ tabIndex: 0 }}
                />
              </div>
              <div data-gallery-card="selected" className="w-64">
                <CardView
                  card={PROGRESS_CARD}
                  selected={true}
                  showDot={false}
                  showGone={false}
                  hover={false}
                  domProps={{ tabIndex: 0 }}
                />
              </div>
              <div data-gallery-card="selectedAttention" className="w-64">
                <CardView
                  card={ATTENTION_CARD}
                  selected={true}
                  showDot={false}
                  showGone={false}
                  hover={false}
                  domProps={{ tabIndex: 0 }}
                />
              </div>
              <div data-gallery-card="draggedSource" className="w-64">
                <CardView
                  card={PROGRESS_CARD}
                  selected={false}
                  showDot={false}
                  showGone={false}
                  hover={false}
                  dimmed
                  domProps={{ tabIndex: 0 }}
                />
              </div>
              <div data-gallery-card="dragOverlay" className="w-64">
                <CardView
                  card={PROGRESS_CARD}
                  selected={false}
                  showDot={false}
                  showGone={false}
                  hover={false}
                  elevated
                  domProps={{ tabIndex: 0 }}
                />
              </div>
              <div data-gallery-card="focused" className="w-64">
                <CardView
                  card={TODO_CARD}
                  selected={false}
                  showDot={false}
                  showGone={false}
                  hover={false}
                  domProps={{ tabIndex: 0 }}
                />
              </div>
              <div data-gallery-card="focusedAttention" className="w-64">
                <CardView
                  card={ATTENTION_CARD}
                  selected={false}
                  showDot={false}
                  showGone={false}
                  hover={false}
                  domProps={{ tabIndex: 0 }}
                />
              </div>
              <div data-gallery-card="focusedMulti" className="w-64">
                <CardView
                  card={TODO_CARD}
                  selected={false}
                  showDot={false}
                  showGone={false}
                  hover={false}
                  multiSelected
                  domProps={{ tabIndex: 0 }}
                />
              </div>
              <div data-gallery-card="elevatedAttention" className="w-64">
                <CardView
                  card={ATTENTION_CARD}
                  selected={false}
                  showDot={false}
                  showGone={false}
                  hover={false}
                  elevated
                  domProps={{ tabIndex: 0 }}
                />
              </div>
              <div data-gallery-card="elevatedMulti" className="w-64">
                <CardView
                  card={TODO_CARD}
                  selected={false}
                  showDot={false}
                  showGone={false}
                  hover={false}
                  multiSelected
                  elevated
                  domProps={{ tabIndex: 0 }}
                />
              </div>
            </div>
          </Demo>
          <Demo title="Move picker">
            <div data-gallery-demo="move-picker" className="w-64">
              <CardView
                card={PROGRESS_CARD}
                selected={false}
                showDot={false}
                showGone={false}
                hover={false}
                isCarousel
                onMoveTo={noop}
              />
            </div>
          </Demo>
          <Demo title="Group PR row">
            <div data-gallery-demo="group-pr-row">
              <GroupPrRow card={GROUP_CARD} />
            </div>
          </Demo>
          <Demo title="Empty state, To Do">
            <div data-gallery-demo="empty-todo">
              <EmptyState column="todo" inboxCount={2} onOpenInbox={noop} />
            </div>
          </Demo>
          <Demo title="Empty state, In Progress">
            <div data-gallery-demo="empty-in-progress">
              <EmptyState column="in_progress" />
            </div>
          </Demo>
          <Demo title="Status pills" wide>
            <div data-gallery-demo="pills">
              <StatusPillSwitcher
                cards={[TODO_CARD, PROGRESS_CARD, ATTENTION_CARD, DONE_CARD]}
                active="in_progress"
                onSelect={noop}
              />
            </div>
          </Demo>
          <Demo title="Column header">
            <div
              data-gallery-demo="column-header"
              className="flex flex-col gap-2"
            >
              <ColumnHeader
                column="in_progress"
                count={3}
                manualEntryBlocked={false}
              />
              <ColumnHeader column="agent_done" count={3} manualEntryBlocked />
            </div>
          </Demo>
          <Demo title="Column resize handle">
            <div data-gallery-demo="resize-handle" className="relative h-24">
              <ColumnResizeHandle
                column="in_progress"
                width={300}
                disabled={false}
                resizing={false}
                onResizeStart={noop}
                onResizeKey={noop}
                onReset={noop}
              />
            </div>
          </Demo>
          <Demo title="Selection bar">
            <div
              data-gallery-demo="selection-bar"
              className="relative h-24 transform-gpu"
            >
              <SelectionBar count={3} onStartGroup={noop} onClear={noop} />
            </div>
          </Demo>
          <Demo title="Failed move alert">
            <div
              data-gallery-demo="failed-move-alert"
              className="relative h-24 transform-gpu"
            >
              <FailedMoveAlert count={3} onDismiss={noop} />
            </div>
          </Demo>
          <Demo title="Search field">
            <div data-gallery-demo="search-field">
              <SearchField
                isCarousel={false}
                status="ready"
                results={SEARCH_RESULTS}
                total={SEARCH_RESULTS.length}
                onTermChange={noop}
                onSelectResult={noop}
              />
            </div>
          </Demo>
        </Section>

        <Section title="Navigation">
          <Demo title="Sidebar" wide>
            <div className="h-64 overflow-x-auto rounded-md border border-border">
              <SidebarProvider className="h-full min-h-0">
                <Sidebar collapsible="none">
                  <SidebarContent>
                    <SidebarGroup>
                      <SidebarGroupLabel>Workspace</SidebarGroupLabel>
                      <SidebarGroupContent>
                        <SidebarMenu>
                          <SidebarMenuItem>
                            <SidebarMenuButton isActive>
                              Overview
                            </SidebarMenuButton>
                          </SidebarMenuItem>
                          <SidebarMenuItem>
                            <SidebarMenuButton>Inbox</SidebarMenuButton>
                          </SidebarMenuItem>
                          <SidebarMenuItem>
                            <SidebarMenuButton>Settings</SidebarMenuButton>
                          </SidebarMenuItem>
                        </SidebarMenu>
                      </SidebarGroupContent>
                    </SidebarGroup>
                  </SidebarContent>
                </Sidebar>
              </SidebarProvider>
            </div>
          </Demo>
        </Section>
        <WorktreeGallery />
      </main>
    </TooltipProvider>
  );
}

function UpdateFlow() {
  const noop = () => {};
  const status: UpdateStatus = {
    current: "4.18.0",
    latest: "4.19.0",
    updateAvailable: true,
    installMode: "global",
    summary: "Answer questions directly in your chat",
    notesUrl: "https://example.test/releases/v4.19.0",
  };
  const banner = {
    dismissedVersion: null,
    onDismiss: noop,
    onRunUpdate: noop,
    pending: false,
    result: undefined,
    failed: false,
  };
  const screens = {
    safe: <StaleTabBar draft={false} onReload={noop} />,
    draft: <StaleTabBar draft onReload={noop} />,
    dialog: <StaleTabBar draft={false} dialog onReload={noop} />,
    failure: (
      <UpdateBanner
        {...banner}
        mode="idle"
        status={{
          ...status,
          lastAuto: {
            ok: false,
            from: status.current,
            to: "4.19.0",
            at: "2026-12-01",
            error: "install-failed",
          },
        }}
      />
    ),
    setting: (
      <div className="mx-auto min-h-64 max-w-xl p-4">
        <UpdatesSection
          status={undefined}
          phase={{ kind: "idle" }}
          loadError={false}
          onRunUpdate={noop}
          settings={{
            updateMode: "tell",
            installMode: "global",
            hasService: true,
          }}
          settingsError={false}
          saving={false}
          saveError={false}
          onModeChange={noop}
        />
      </div>
    ),
  };
  const state = new URLSearchParams(location.search).get("state");
  const screen = Object.entries(screens).find(([key]) => key === state);
  if (screen) {
    return <main className="bg-background text-foreground">{screen[1]}</main>;
  }
  return (
    <main className="flex flex-col gap-6 bg-background py-4 text-foreground">
      <h1 className="px-4 text-lg font-semibold">Dispatch updates</h1>
      <div className="flex flex-col gap-2">
        {screens.safe}
        {screens.draft}
        {screens.dialog}
        <UpdateBanner {...banner} status={status} />
        <UpdateBanner
          {...banner}
          status={{
            ...status,
            summary: "Chat improvements and easier session restarts. ".repeat(
              12,
            ),
          }}
        />
        <UpdateBanner {...banner} mode="idle" status={status} />
        {screens.failure}
      </div>
      <div className="flex flex-col gap-6 px-4">
        <Section title="Update settings">
          {[
            "Tell me",
            "Idle unavailable",
            "Load error",
            "Loading",
            "Save error",
          ].map((title) => (
            <Demo title={title} key={title}>
              <UpdatesSection
                status={status}
                phase={{ kind: "idle" }}
                loadError={false}
                onRunUpdate={noop}
                settings={
                  title === "Load error" || title === "Loading"
                    ? undefined
                    : {
                        updateMode: "tell",
                        installMode: "global",
                        hasService: title !== "Idle unavailable",
                      }
                }
                settingsError={title === "Load error"}
                saving={false}
                saveError={title === "Save error"}
                onModeChange={noop}
              />
            </Demo>
          ))}
        </Section>
        <Section title="Session restart">
          {["Ready", "Pending", "Busy"].map((title) => (
            <Demo title={title} key={title}>
              <RestartNotice
                feature={PROCESS_FEATURES[0]?.label ?? "new features"}
                agentLabel="Example"
                pending={title === "Pending"}
                error={title === "Busy" ? "turn-running" : null}
                onRestart={noop}
              />
            </Demo>
          ))}
        </Section>
      </div>
    </main>
  );
}

const chatHistory = Array.from({ length: 200 }, (_, i): ChatEvent => ({
  id: String(i),
  seq: i,
  type: i % 2 === 0 ? "user" : "assistant",
  text:
    i % 2 === 0
      ? "Check report " + String(i / 2 + 1) + "."
      : "The totals agree.",
}));

function ComposerRecall() {
  const params = new URLSearchParams(location.search);
  const mode = params.get("mode") ?? "";
  const [preset, setPreset] = useState<{ text: string } | null>(null);
  const [restore, setRestore] = useState<{ id: number; text: string } | null>(
    null,
  );
  const [events, setEvents] = useState<ChatEvent[]>(() => {
    const prompts = params.has("empty")
      ? []
      : [
          "Review the patch.",
          "Check the tests.\nList failures.",
          "Summarize the changes.",
        ];
    if (params.has("slash")) prompts.push("/compact");
    return prompts.map((text, seq) => ({
      id: String(seq),
      seq,
      type: "user",
      text,
    }));
  });
  return (
    <main className="flex h-dvh flex-col bg-background text-foreground">
      <div className="flex flex-wrap justify-center gap-2 p-4">
        <Button onClick={() => setPreset({ text: "Returned message" })}>
          Return message
        </Button>
        <Button
          variant="secondary"
          onClick={() => setPreset({ text: "Ask about this finding" })}
        >
          Suggest finding
        </Button>
        <Button
          variant="secondary"
          onClick={() =>
            setRestore({
              id: (restore?.id ?? 0) + 1,
              text: "Interrupted message",
            })
          }
        >
          Restore interrupted message
        </Button>
      </div>
      <SessionChat
        sessionId="gallery:recall"
        events={events}
        preset={preset}
        restore={restore}
        live
        load="success"
        found
        hasOlder={false}
        loadingOlder={false}
        formatNote={null}
        status={null}
        composer={{
          enabled: true,
          parkedNotice: mode.startsWith("parked")
            ? "Session parked"
            : undefined,
        }}
        sendPending={false}
        sendFeedback={null}
        onLoadOlder={noop}
        onRetry={noop}
        onSend={(text) => {
          if (mode.endsWith("failed")) return Promise.resolve(false);
          setEvents((old) => [
            ...old,
            { id: String(old.length), seq: old.length, type: "user", text },
          ]);
          return Promise.resolve(true);
        }}
      />
    </main>
  );
}

const formatRequest: StreamRequest = {
  id: "format",
  kind: "question",
  agent: "Agent",
  toolName: "",
  summary: "",
  input: "",
  canAllowSession: false,
  at: "",
  questions: [
    {
      question: "Which file format do you want?",
      options: ["Text", "PDF"],
      multiSelect: false,
    },
  ],
};

function questionStream(
  open: boolean,
  onAnswer: () => void,
): SessionChatStream {
  return {
    requests: open ? [formatRequest] : [],
    answering: null,
    answerError: null,
    onAnswer,
    answerInTerminal: null,
    notice: null,
    stop: null,
    hint: null,
    terminalAction: null,
    terminalPending: false,
    terminalError: null,
    onTerminalAction: noop,
  };
}

function RepeatedQuestions() {
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [updated, setUpdated] = useState(false);
  const format = {
    question: "Which format?",
    options: ["Text", "Text", "PDF"],
    multiSelect: false,
  };
  const size = {
    question: "Which size?",
    options: ["Small", "Large"],
    multiSelect: false,
  };
  const lines = [
    { question: format.question, answer: "PDF" },
    { question: format.question, answer: "PDF" },
    { question: size.question, answer: "Small" },
  ];
  return (
    <main className="flex h-dvh flex-col gap-4 bg-background p-4 text-foreground">
      <ChatRequestCard
        request={{
          ...formatRequest,
          questions: [format, size],
        }}
        pending={false}
        error={null}
        onAnswer={noop}
        draft={draft}
        onDraft={setDraft}
        waiting={0}
        onLeave={noop}
      />
      <Button onClick={() => setUpdated(true)}>Update answers</Button>
      <ChatResolvedCard
        card={{
          kind: "question",
          asked: "Questions",
          answer: "Answered",
          tone: "ok",
          lines: updated ? lines.slice(2) : lines,
          note: null,
        }}
        event={{
          type: "tool",
          name: "Question",
          summary: "",
          detail: { kind: "question", questions: [format, format, size] },
        }}
        running={false}
      />
    </main>
  );
}

function SessionSwitch() {
  const [sessionId, setSessionId] = useState("gallery:a");
  return (
    <main className="flex h-dvh flex-col bg-background text-foreground">
      <div className="flex justify-center p-4">
        <Button onClick={() => setSessionId("gallery:b")}>
          Switch to session B
        </Button>
      </div>
      <SessionChat
        sessionId={sessionId}
        events={[]}
        live
        load="success"
        found
        hasOlder={false}
        loadingOlder={false}
        formatNote={null}
        status={null}
        composer={{ enabled: true }}
        sendPending={false}
        sendFeedback={null}
        onLoadOlder={noop}
        onRetry={noop}
        onSend={() => Promise.resolve(true)}
        stream={questionStream(sessionId === "gallery:a", noop)}
      />
    </main>
  );
}

function ChatTimeline() {
  const [older, setOlder] = useState(false);
  const [other, setOther] = useState(false);
  const [mode, setMode] = useState("Ready");
  const stream = mode === "Stream" || mode === "Append";
  const edit = (seq: number, path: string): ChatEvent => ({
    type: "tool",
    id: seq === 41 ? "edit" : "file" + seq,
    seq,
    name: "Edit",
    summary: "Edit " + path,
    detail: {
      kind: "edit",
      path,
      added: 2,
      removed: 1,
      truncated: false,
      hunks: [
        {
          oldStart: 1,
          newStart: 1,
          lines: [
            " /* Summary",
            "  * Count */",
            "-const count = 1;",
            "+const count = 2;",
            '+const title = "' + "sample".repeat(18) + '";',
          ],
        },
      ],
    },
    result: { isError: false, text: "", truncated: false },
  });
  const events: ChatEvent[] = [
    ...chatHistory.slice(0, 40),
    {
      type: "user",
      id: "start",
      seq: 40,
      text: "Update the totals.",
      at: "2025-03-05T12:00:00Z",
    },
    edit(41, "index.ts"),
    { type: "notice", id: "note", seq: 42, text: "The first file was saved." },
    edit(43, "src/" + "summary".repeat(12) + ".ts"),
    {
      type: "assistant",
      id: "done",
      seq: 115,
      text: "Updated both files.",
      at: "2025-03-05T12:00:07Z",
    },
  ];
  if (mode === "File") {
    events.splice(42, 2);
    events[42] = {
      id: "done",
      seq: 115,
      type: "assistant",
      text: "Updated the file.",
    };
  }
  if (mode === "Many")
    events.splice(
      44,
      0,
      ...Array.from({ length: 60 }, (_, i) =>
        edit(50 + i, "report" + i + ".ts"),
      ),
    );
  const params = new URLSearchParams(location.search);
  if (params.has("paged")) {
    if (params.get("paged") !== "stream")
      events.unshift({
        type: "turn",
        id: "paged-end",
        seq: -1,
        durationMs: 2000,
      });
    events.unshift({
      type: "thinking",
      id: "paged-work",
      seq: -2,
      text: "Checking.",
    });
    if (older)
      events.unshift({
        type: "user",
        id: "paged-user",
        seq: -3,
        text: "Check the previous result.",
      });
  } else if (older)
    events.unshift(
      { type: "user", id: "older", seq: -3, text: "Check the start." },
      {
        type: "thinking",
        id: "early",
        seq: -2,
        text: "Read the previous file.",
      },
      {
        type: "assistant",
        id: "early-answer",
        seq: -1,
        text: "The first file is ready.",
      },
    );
  if (stream || mode === "Stop") {
    events.push(
      { type: "user", seq: 120, id: "more", text: "Explain the change." },
      { type: "thinking", seq: 121, id: "thinking", text: "Check the totals." },
      {
        type: "assistant",
        id: "reply",
        seq: 122,
        partial: true,
        ended: !stream,
        text:
          mode === "Stream"
            ? "First block"
            : "First block updated.\n\nSecond block",
      },
    );
    if (!stream)
      events.push({
        type: "notice",
        id: "stop",
        seq: 123,
        text: "Stopped by you",
      });
  }
  return (
    <main className="flex h-dvh flex-col bg-background text-foreground">
      <div className="flex flex-wrap gap-1 p-2">
        <Button size="sm" onClick={() => setOther((value) => !value)}>
          Switch
        </Button>
        {[
          "Ready",
          "Empty",
          "Loading",
          "Error",
          "One",
          "File",
          "Many",
          "Stream",
          "Append",
          "Stop",
        ].map((state) => (
          <Button
            variant="ghost"
            size="sm"
            key={state}
            onClick={() => setMode(state)}
          >
            {state}
          </Button>
        ))}
      </div>
      <SessionChat
        sessionId={other ? "chat:other" : "chat:timeline"}
        agentLabel="Codex"
        load={
          mode === "Loading"
            ? "pending"
            : mode === "Error"
              ? "error"
              : "success"
        }
        events={
          other || mode === "One"
            ? events.slice(0, 1)
            : mode === "Empty"
              ? []
              : events
        }
        working={!other && (stream || (mode === "Empty" && params.has("cold")))}
        history={!stream}
        live
        found
        hasOlder={!older && !other && mode === "Ready"}
        loadingOlder={false}
        formatNote={null}
        status={null}
        composer={{ enabled: true }}
        sendPending={false}
        sendFeedback={null}
        onLoadOlder={() => setOlder(true)}
        onRetry={() => setMode("Ready")}
        onSend={() => Promise.resolve(true)}
      />
    </main>
  );
}

function ChatReadAids() {
  const [ended, setEnded] = useState(false);
  const code =
    'const summary = "' + "Reading the latest changes. ".repeat(4) + '";';
  const events: ChatEvent[] = [
    {
      id: "prompt",
      seq: 1,
      type: "user",
      at: "2025-03-05T12:30:00Z",
      text: "Show the summary as code.",
    },
    {
      id: "answer",
      seq: 2,
      type: "assistant",
      at: "2025-03-05T12:31:00Z",
      text:
        "Here is the **summary**.\n\n~~~ts\n" +
        code +
        "\n~~~\n\n~~~\nReady\n~~~",
    },
    {
      id: "folded",
      seq: 3,
      type: "user",
      at: "2025-03-05T12:32:00Z",
      text: "  Follow up\n\n" + "Check the next line.\n".repeat(12),
    },
    {
      id: "stream",
      seq: 4,
      type: "assistant",
      partial: true,
      ended,
      text:
        "Here is the total.\n\n~~~js\nconst total = 42" +
        (ended ? "\n~~~" : ""),
    },
  ];
  return (
    <main className="flex h-dvh flex-col bg-background text-foreground">
      <ChatMessageList
        events={events}
        history
        live
        hasOlder={false}
        loadingOlder={false}
        onLoadOlder={() => {}}
      />
      <Button
        type="button"
        className="self-center"
        onClick={() => setEnded(true)}
      >
        Finish answer
      </Button>
    </main>
  );
}

function ChatMotion() {
  const [run, setRun] = useState(0);
  const [events, setEvents] = useState(chatHistory);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!run) return;
    const append = (event: ChatEvent) => setEvents((old) => [...old, event]);
    const timers = [
      setTimeout(
        () =>
          append({
            id: "send",
            seq: 200,
            type: "user",
            text: "Check the file names.",
          }),
        400,
      ),
      setTimeout(
        () =>
          append({
            id: "reply",
            seq: 201,
            type: "assistant",
            text: "I will check",
          }),
        1200,
      ),
      setTimeout(
        () =>
          setEvents((old) =>
            old.map((event) =>
              event.id === "reply"
                ? {
                    ...event,
                    text: "I will check the file names.\n\nI will start with the index.",
                  }
                : event,
            ),
          ),
        1270,
      ),
      setTimeout(
        () =>
          append({
            id: "tool",
            seq: 202,
            type: "tool",
            name: "Read",
            summary: "index.md",
            detail: { kind: "read", path: "index.md" },
          }),
        2200,
      ),
      setTimeout(() => setOpen(true), 3100),
      setTimeout(() => setOpen(false), 6500),
    ];
    return () => timers.forEach((timer) => clearTimeout(timer));
  }, [run]);
  return (
    <main className="flex h-dvh flex-col bg-background text-foreground">
      <div className="flex items-center justify-center gap-4 p-4">
        <Button
          onClick={() => {
            setEvents(chatHistory);
            setOpen(false);
            setRun((n) => n + 1);
          }}
        >
          Play
        </Button>
        <span className="text-sm">
          Scroll up to stop at a message. Select Jump to latest to follow new
          messages.
        </span>
      </div>
      <SessionChat
        events={events}
        live
        load="success"
        found
        hasOlder={false}
        loadingOlder={false}
        formatNote={null}
        status={null}
        composer={{ enabled: true }}
        sendPending={false}
        sendFeedback={null}
        onLoadOlder={noop}
        onRetry={noop}
        onSend={(text) => {
          setEvents((old) => [
            ...old,
            {
              id: "local" + String(old.length),
              seq: old.length,
              type: "user",
              text,
            },
          ]);
          return Promise.resolve(true);
        }}
        stream={questionStream(open, () => setOpen(false))}
      />
    </main>
  );
}

function QueuedGallery() {
  const rows: QueueRow[] = [
    "Check the migration.",
    "Add a test for a missing file.",
    "Run the unit tests.",
    "Summarize the changes.",
  ].map((text, position) => ({
    id: String(position),
    position,
    ownerId: "gallery",
    sessionId: "chat:gallery",
    text,
    files: [],
    state: "waiting",
    reason: null,
    holdId: null,
    rev: 1,
  }));
  const first = rows[0];
  const callbacks = {
    onSend: noop,
    onSendQueue: noop,
    onRemove: noop,
    onCopy: noop,
    onFocusComposer: noop,
  };
  const held = rows.slice(0, 2).map((row) => ({
    ...row,
    state: "held" as const,
    reason: "stopped",
    holdId: "stop",
  }));
  const files = [
    { name: "migration.sql", kind: "text" },
    { name: "schema.png", kind: "image" },
  ];
  return (
    <main className="min-h-dvh bg-background p-4 text-foreground">
      <div className="@container/chat mx-auto flex max-w-2xl flex-col gap-4">
        <h2>Waiting during a turn</h2>
        <QueuedMessages {...callbacks} rows={[first]} />
        <ChatComposer
          state={{ enabled: true }}
          pending={false}
          feedback={null}
          onSend={() => Promise.resolve(false)}
          status={{ label: "working", tone: "neutral" }}
          stop={{ pending: false, onStop: noop }}
        />
        <h2>Held</h2>
        <QueuedMessages {...callbacks} rows={held} />
        <h2>Failed to send</h2>
        <QueuedMessages
          {...callbacks}
          rows={[{ ...first, state: "failed", reason: "not-sent" }]}
        />
        <h2>Uncertain delivery</h2>
        <QueuedMessages
          {...callbacks}
          rows={[{ ...first, state: "failed", reason: "unknown" }]}
        />
        <h2>Long queue</h2>
        <QueuedMessages {...callbacks} rows={rows} />
        <h2>Expanded queue</h2>
        <QueuedMessages {...callbacks} rows={rows} defaultExpanded />
        <h2>Files</h2>
        <QueuedMessages {...callbacks} rows={[{ ...first, files }]} />
        <h2>Sending</h2>
        <ChatEventRow
          event={{ type: "user", id: first.id, seq: 1, text: first.text }}
        />
        <h2>Saving</h2>
        <ChatComposer
          state={{ enabled: true }}
          pending
          feedback={null}
          preset={{ text: first.text }}
          onSend={() => Promise.resolve(false)}
        />
      </div>
    </main>
  );
}

function ComposerRow() {
  const query = new URLSearchParams(location.search);
  const kind = query.get("kind") ?? "plain";
  const question = kind === "question";
  const working = query.get("working") === "1";
  const sonnet = query.get("model") === "sonnet";
  const label =
    query.get("label") ??
    (sonnet
      ? "Sonnet 5.5"
      : query.get("long") === "1"
        ? "Claude Sonnet 4.5 long model name"
        : DEFAULT_MODEL_LABEL);
  const width = Number(query.get("w") ?? 390);
  const ref = useCssVars({ "--chat-width": `${width}px` });
  return (
    <div ref={ref} className="@container/chat w-(--chat-width)">
      <ChatComposer
        state={{ enabled: true }}
        pending={false}
        feedback={null}
        onSend={() => Promise.resolve(false)}
        requestOpen={question}
        placeholder={question ? "Type your own answer" : undefined}
        status={
          working
            ? { label: "working", tone: "neutral" }
            : { label: "idle", tone: "muted" }
        }
        stop={working && !question ? { pending: false, onStop: noop } : null}
        terminal={
          kind === "card"
            ? { action: "continue", pending: false, onAction: noop }
            : null
        }
        account={
          query.get("account") === "0"
            ? null
            : {
                options: [],
                selectedId: "default",
                selectedName: "Default",
                pending: false,
                notes: [],
                onPick: noop,
              }
        }
        model={{
          providers: [
            {
              id: "claude",
              label: "Claude",
              icon: "claude",
              models: [
                {
                  id: "sonnet",
                  label,
                  optionSets: [
                    {
                      id: "effort",
                      label: "Effort",
                      value: "high",
                      choices: [
                        { value: "high", label: sonnet ? "High" : "high" },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
          selection: { providerId: "claude", modelId: "sonnet" },
          pending: false,
          disabledReason: null,
          note: null,
          onOpen: noop,
          onPick: noop,
        }}
      />
    </div>
  );
}

const rootEl = document.getElementById("gallery");
if (!rootEl) {
  throw new Error("Missing #gallery element");
}

const thinkingEvents: ChatEvent[] = [
  { id: "send", seq: 1, type: "user", text: "Check the file name." },
  {
    id: "tool",
    seq: 2,
    type: "tool",
    name: "Read",
    summary: "index.md",
    detail: { kind: "read", path: "index.md" },
  },
  {
    id: "reply",
    seq: 3,
    type: "assistant",
    text: "The file name is index.md.",
  },
];

const thinkingFrames: ActivityItem[][] = [
  [],
  [{ kind: "status", label: "Pondering", thinking: true }],
  [
    {
      kind: "tool",
      label: "index.md",
      work: { kind: "read", input: "index.md" },
      detail: "index.md",
    },
  ],
  [],
];

const sampleAnswer =
  "Here is a **streaming example**.\n\n~~~ts\n" +
  'const label = "A long line stays inside this code block on a narrow screen.";\n'.repeat(
    12,
  ) +
  "~~~\n\nThe answer is complete.";
function ChatActivityGallery() {
  const streaming = location.hash === "#chat-stream";
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!streaming) return;
    const timer = setInterval(
      () => setCount((n) => (n >= sampleAnswer.length + 240 ? 0 : n + 12)),
      80,
    );
    return () => clearInterval(timer);
  }, [streaming]);
  const scrolling = location.hash === "#chat-scroll";
  const [phase, setPhase] = useState(0);
  const finished =
    location.hash === "#chat-finished" || (scrolling && phase === 2);
  const base = scrolling ? chatHistory.length : 1;
  const single = location.hash === "#chat-tool";
  const preview = streaming
    ? count < sampleAnswer.length
    : scrolling
      ? phase === 1
      : finished || single || location.hash === "#chat-running";
  const result = { text: "Passed", isError: false, truncated: false };
  const tools: ChatEvent[] = single
    ? []
    : Array.from({ length: 20 }, (_, i) => ({
        type: "tool",
        id: `read-${i}`,
        seq: base + i,
        name: "Read",
        summary: `Read file-${i}.ts`,
        detail: { kind: "read", path: `file-${i}.ts` },
        result,
      }));
  tools.push({
    type: "tool",
    id: "test",
    seq: base + tools.length,
    name: "Bash",
    summary: "Run tests",
    detail: { kind: "bash", command: "npm test" },
    ...(finished ? { result } : {}),
  });
  const [step, setStep] = useState(-1);
  const items = thinkingFrames[step];
  const events: ChatEvent[] = streaming
    ? []
    : scrolling
      ? [...chatHistory, ...(phase === 0 ? [] : tools)]
      : preview
        ? tools
        : thinkingEvents.slice(0, step < 0 ? 0 : Math.max(1, step));
  if (streaming) {
    events.push({
      type: "user",
      id: "prompt",
      seq: 0,
      text: "Show me a code example.",
    });
    if (count > 0)
      events.push({
        type: "assistant",
        id: "reply",
        seq: 1,
        text: sampleAnswer.slice(0, count),
        partial: count < sampleAnswer.length,
      });
  }
  if (scrolling && finished)
    events.push({
      type: "assistant",
      seq: events.length,
      id: "done",
      text: "All tests passed.",
    });
  useEffect(() => {
    if (!items) return;
    const timer = setTimeout(() => setStep(step + 1), 1500);
    return () => clearTimeout(timer);
  }, [step, items]);
  return (
    <main className="flex h-dvh flex-col bg-background text-foreground">
      {scrolling ? (
        <div className="flex justify-center gap-2">
          {[0, 1, 2].map((index) => (
            <Button
              key={index}
              data-testid={`scroll-phase-${index}`}
              aria-pressed={phase === index}
              onClick={() => setPhase(index)}
            >
              {["History", "Running", "Finished"][index]}
            </Button>
          ))}
        </div>
      ) : (
        !streaming &&
        !preview && (
          <Button
            className="self-center"
            disabled={!!items}
            onClick={() => setStep(0)}
          >
            Play
          </Button>
        )
      )}
      <SessionChat
        live
        working={preview || !!items}
        activity={
          items?.length ? { items, at: new Date().toISOString() } : null
        }
        events={events}
        load="success"
        found={streaming || scrolling || preview || step >= 0}
        hasOlder={false}
        loadingOlder={false}
        formatNote={null}
        status={null}
        composer={{ enabled: true }}
        sendPending={false}
        sendFeedback={null}
        onLoadOlder={() => {}}
        onRetry={() => {}}
        onSend={() => Promise.resolve(false)}
      />
    </main>
  );
}

function ChatCopy() {
  const source = [
    "Run `pwd` in the terminal.",
    "```sh",
    "pwd",
    "```",
    "",
    "````markdown",
    "```js",
    "\tconsole.log('hello')",
    "```",
    "````",
    "",
    "```sh",
    "echo " + "a long line of text ".repeat(16),
    "```",
  ].join("\n");
  return (
    <main className="min-h-dvh bg-background p-4 text-foreground">
      <div className="mx-auto flex max-w-2xl flex-col gap-4">
        <Markdown source={source} />
        <ChatToolDetail detail={{ kind: "bash", command: "git status" }} />
      </div>
    </main>
  );
}

function RerunGallery() {
  const state = new URLSearchParams(location.search).get("state");
  const limited = state === "limited";
  const [open, setOpen] = useState(true);
  const [picked, setPicked] = useState<string | null>(null);
  const [model, setModel] = useState("claude-sonnet-5-5");
  const [effort, setEffort] = useState("high");
  const ref = useRef<HTMLButtonElement>(null);
  const options = [
    { id: "personal", name: "Personal", disabledReason: null },
    {
      id: "team",
      name: "Platform engineering and infrastructure review account",
      disabledReason: null,
    },
  ];
  const choice = startAccountChoice({
    options,
    picked,
    review: {
      account: "personal",
      limitedAccountId: limited ? "personal" : undefined,
    },
    activeId: "personal",
    cardAccount: undefined,
    boardDefault: null,
  });
  const path = "/work/api";
  return (
    <StartDialog
      open={open}
      onOpenChange={setOpen}
      onCancel={() => setOpen(false)}
      title={state === "re-review" ? "acme/api#42 · Re-review" : "acme/api#42"}
      ariaLabel="Start review"
      startRef={ref}
      canStart
      pending={false}
      failure={null}
      onStart={() => setOpen(false)}
      workspace={{
        folders: ["/work"],
        selectedFolder: "/work",
        repos: [{ path, name: "api", base: "main" }],
        newChat: state === "missing",
        missingRepos: state === "missing" ? ["/archive/shared-lib"] : undefined,
        pinned: { path, base: "main", label: "This pull request" },
        noRepository: null,
        defaultChecked: false,
        toggles: {},
        bases: {},
        browser: {
          open: false,
          onOpenChange: noop,
          listing: undefined,
          loading: false,
          error: false,
          onNavigate: noop,
        },
        onSelectFolder: noop,
        onRemoveFolder: noop,
        onAddFolder: () => Promise.resolve(null),
        onToggleRepo: noop,
        onBaseChange: noop,
      }}
      account={{
        options,
        selectedId: choice.selectedId,
        sourceText: choice.sourceText,
        note: null,
        onPick: setPicked,
      }}
      limitNotice={limited ? reviewLimitNotice(options, "personal") : undefined}
      fields={
        <PrReviewModelFields
          model={model}
          effort={effort}
          onModelChange={setModel}
          onEffortChange={setEffort}
        />
      }
    />
  );
}

function ReReviewGallery() {
  const state = new URLSearchParams(location.search).get("state");
  const partial = state === "partial";
  const moved = state === "head-moved";
  const long = state === "long";
  const size = state === "many" ? 80 : state === "one" || long ? 1 : 8;
  const threads = Array.from({ length: size }, (_, i): ReReviewThread => ({
    id: i === 5 ? "body:5" : String(i),
    origin: i === 2 ? "bot" : i === 3 ? "other" : i === 1 ? "user" : "dispatch",
    author: i === 2 ? "checks[bot]" : "ana",
    path: "src/cache.ts",
    line: 14 + i,
    outdated: false,
    firstComment: long
      ? "Clear stale keys. ".repeat(30).slice(0, 500)
      : "Does this clear the cached value when the request fails?",
    firstCommentId: i === 5 ? null : i + 1,
    diffBase: "abc1234",
    lastCommentAt: "",
  }));
  const verdicts = threads.slice(0, size === 1 ? 1 : -1).map(({ id }, i) => ({
    threadId: id,
    verdict: THREAD_VERDICTS[[2, 1, 2, 1, 3, 2, 0][i % 7]],
    reason:
      i % 7 === 6
        ? "The failure handler clears the cache."
        : "Check the failure path for stale entries.",
    reply: long
      ? "Please clear the stale value. ".repeat(80).slice(0, 2000)
      : "Please add a regression test.",
    proven: true,
    proof: { commit: "ac23456e5", lines: [14, 18] as [number, number] },
  }));
  const [edits, setEdits] = useState<NonNullable<ReviewRun["verdictEdits"]>>(
    {},
  );
  const run: ReviewRun = {
    id: "run",
    kind: "re-review",
    status: state === "running" ? "running" : "done",
    headSha: "abc12345",
    costAtStartUsd: 0,
    costUsd: 1,
    startedAt: "",
    model: "model",
    effort: "high",
    capUsd: 3,
    playbook: "",
    findingsPath: "",
    findings:
      size === 1
        ? []
        : [
            {
              id: "a",
              file: "src/cache.ts",
              line: 30,
              severity: "nit",
              comment: "Remove the unused import.",
              reason: "Unused",
            },
          ],
    dismissed: [],
    edits: {},
    threads,
    verdicts,
    verdictEdits: edits,
    skippedResolved: 2,
  };
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [summary, setSummary] = useState({
    selected: state === "dialog",
    text: summaryText(run),
  });
  const [pass, setPass] = useState(() => passState(run, []));
  const [dialog, setDialog] = useState(state === "dialog");
  const [event, setEvent] = useState<"COMMENT" | "APPROVE">("COMMENT");
  const ref = useCssVars({
    "--review-width": state === "phone" ? "390px" : "960px",
  });
  const {
    request,
    replied: posted,
    progress,
    remaining: count,
    locations,
  } = replyPlan(
    run,
    partial || moved
      ? [{ runId: run.id, replyThreadIds: ["0"], reviewUrl: "", partial: true }]
      : [],
    drafts,
    summary,
    passTally(run.findings, pass).toPost,
    null,
  );
  const common = {
    agentLabel: "Review agent",
    run,
    costLine: "1m · $1.00",
    chat: null,
    locked: state === "error",
    context: (
      <PrReviewContext
        line={{
          clonePath: "~/work/api",
          base: null,
          extras: null,
          extraPaths: [],
          warnings:
            size === 80
              ? [
                  "The reviewed commit is gone after a force push. Compared with the base branch.",
                ]
              : [],
        }}
      />
    ),
  };
  return (
    <main
      ref={ref}
      className="mx-auto w-(--review-width) max-w-full bg-background p-4 text-foreground"
    >
      {state === "empty" ? (
        <Alert>
          <AlertDescription>
            {reviewFailureText({ error: "nothing-to-re-review" })}
          </AlertDescription>
        </Alert>
      ) : state === "running" ? (
        <PrReviewRunning
          {...common}
          stopping={false}
          live
          runningAgain={false}
          raiseCap={null}
          error={null}
          onCancel={noop}
          onRunAgain={noop}
          onSkip={noop}
        />
      ) : (
        <PrReReviewResult
          {...common}
          repository="acme/api"
          drafts={drafts}
          posted={posted}
          summary={summary}
          notice={
            moved || state === "error"
              ? reviewFailureText({
                  error: moved ? "head-moved" : "pr-not-open",
                })
              : null
          }
          progress={progress}
          busy={false}
          moved={moved}
          postLabel={reReviewLabel(count, progress !== null, moved)}
          onReply={(id, d) => setDrafts({ ...drafts, [id]: d })}
          onSummary={setSummary}
          onVerdict={(id, kind) => {
            const next = { ...edits };
            if (kind) next[id] = kind;
            else delete next[id];
            setEdits(next);
          }}
          onFull={noop}
          onReReview={noop}
          onPost={() => setDialog(true)}
        >
          <PrFindingTable
            findings={run.findings}
            state={pass}
            texts={{}}
            locked={false}
            onDecide={(ids, d) => setPass(withDecision(pass, ids, d))}
          />
        </PrReReviewResult>
      )}
      {dialog && (
        <PrReviewConfirm
          where="acme/api#42"
          title="Cache invalidation"
          preview={{
            headSha: run.headSha,
            headMatches: true,
            prOpen: true,
            inline: run.findings
              .filter((f) => pass.kept.has(f.id))
              .map((f) => ({ ...f, findingId: f.id, inDiff: true })),
            body: [],
          }}
          findings={run.findings}
          reReview={request}
          locations={locations}
          summary=""
          event={event}
          approveBlocked={reReviewApproveBlock({
            threads,
            verdicts,
            edits,
            keptNewSeverities: [],
          })}
          posting={false}
          error={null}
          onEventChange={setEvent}
          onSummaryChange={noop}
          onConfirm={() => setDialog(false)}
          onClose={() => setDialog(false)}
        />
      )}
    </main>
  );
}

function CodexGallery() {
  const now = 1700000000000;
  const ready = {
    state: "ready",
    version: "0.178.0",
    maskedEmail: "de***@example.org",
    plan: "Plus",
  } as const;
  const weekly = {
    usedPercent: 42,
    resetsAt: 1700090000,
    windowDurationMins: 10080,
  };
  const stories: Record<string, CodexAccount | undefined> = {
    pending: undefined,
    "not-installed": { state: "not-installed", version: null },
    "too-old": { state: "too-old", version: "0.177.0" },
    "unknown-version": { state: "too-old", version: null },
    "not-logged-in": { state: "not-logged-in", version: null },
    weekly: { ...ready, usage: { weekly, atLimit: false } },
    session: {
      ...ready,
      usage: {
        weekly,
        session: {
          usedPercent: 100,
          resetsAt: 1700003600,
          windowDurationMins: 300,
        },
        atLimit: null,
      },
    },
    "no-window": { ...ready, usage: { atLimit: null } },
    limit: {
      ...ready,
      usage: {
        weekly: { ...weekly, usedPercent: 100 },
        session: {
          usedPercent: 2,
          resetsAt: 1700003600,
          windowDurationMins: 300,
        },
        atLimit: true,
      },
    },
    "limit-muted": { ...ready, usage: { weekly, atLimit: true } },
    "no-usage": ready,
    "long-email": {
      ...ready,
      maskedEmail: "de***@" + "example.".repeat(18) + "org",
    },
    error: { state: "error", version: null },
  };
  return (
    <main className="flex flex-col gap-2 bg-background p-4">
      {Object.entries(stories).map(([name, account]) => (
        <section key={name} id={name}>
          <CodexAccountRow
            account={account}
            now={now}
            thresholds={DEFAULT_USAGE_THRESHOLDS}
            onRecheck={noop}
          />
        </section>
      ))}
    </main>
  );
}

function AccountLoginGallery() {
  const label = "Engineering and product development for international teams";
  return (
    <main className="flex flex-col gap-3 bg-background p-4">
      {(["login-expired", "needs-login", "running", "stuck"] as const).map(
        (id, position) => (
          <AccountRow
            key={id}
            account={{
              id,
              ...(id === "running" || id === "stuck"
                ? { state: "login-expired", renewal: id }
                : { state: id }),
              position,
              label,
              displayName: label,
              orgName: "Example",
              subscriptionType: "pro",
              isDefault: false,
              usage: { status: "unavailable", windows: [], fetchedAt: null },
              limitedUntil: null,
              buckets: [],
              inUse: false,
            }}
            active={false}
            now={0}
            thresholds={DEFAULT_USAGE_THRESHOLDS}
            email="work@example.com"
            reloginDisabled={false}
            onSwitch={noop}
            onRelogin={noop}
            onRemove={noop}
            onRemoveDuplicate={noop}
            onLabel={noop}
          />
        ),
      )}
    </main>
  );
}

createRoot(rootEl).render(
  <StrictMode>
    {location.hash === "#queued-messages" ? (
      <QueuedGallery />
    ) : location.hash === "#codex-account" ? (
      <CodexGallery />
    ) : location.hash === "#account-login" ? (
      <AccountLoginGallery />
    ) : location.hash === "#review-rerun" ? (
      <RerunGallery />
    ) : location.hash === "#re-review" ? (
      <ReReviewGallery />
    ) : location.hash === "#update-flow" ? (
      <UpdateFlow />
    ) : location.hash === "#chat-copy" ? (
      <ChatCopy />
    ) : location.hash === "#repeated-questions" ? (
      <RepeatedQuestions />
    ) : location.hash === "#session-switch" ? (
      <SessionSwitch />
    ) : location.hash === "#chat-timeline" ? (
      <ChatTimeline />
    ) : location.hash === "#chat-read-aids" ? (
      <ChatReadAids />
    ) : location.hash === "#chat-motion" ? (
      <ChatMotion />
    ) : [
        "#chat-stream",
        "#chat-scroll",
        "#chat-thinking",
        "#chat-running",
        "#chat-finished",
        "#chat-tool",
      ].includes(location.hash) ? (
      <ChatActivityGallery />
    ) : location.hash === "#composer-recall" ? (
      <ComposerRecall />
    ) : location.hash === "#composer-row" ? (
      <ComposerRow />
    ) : (
      <Gallery />
    )}
  </StrictMode>,
);
