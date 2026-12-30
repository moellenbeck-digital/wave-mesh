import { CString, ptr } from "bun:ffi";
import { profileKeyOf, profileName, readNotice } from "@wave/ipc";
import { diagnosticView, summarizeEvents } from "./diagnostics-view.ts";
import {
  DEVICES,
  type Editor,
  type ManagementController,
  navigationEntries,
  SERVICES,
} from "./management.ts";
import { pageTitle } from "./management-desktop.ts";
import { managementWords } from "./management-messages.ts";
import { type DirectoryRow, directoryRows } from "./management-view.ts";
import type { ManagementWindow } from "./management-window.ts";
import { locale, t } from "./messages.ts";
import {
  autorelease,
  cls,
  flippedDocumentView,
  type Id,
  mainDisplaySize,
  makeHandler,
  msg,
  msg1,
  msg1Double,
  msg2,
  msg3,
  msgDouble,
  msgInt,
  msgSize,
  NIL,
  nsString,
  sel,
  sharedApplication,
  withAutoreleasePool,
} from "./objc.ts";
import { DARK } from "./product-colors.ts";
import { nsColor, PALETTE } from "./window-macos.ts";
import { wordmarkDarkPng } from "./wordmark-data.ts";

/** Tags of the sidebar entries start here, in the order of `navigationEntries()`. */
const NAV_TAG = 140;
const textOf = (field: Id): string => new CString(msg(msg(field, "stringValue"), "UTF8String")).toString();
const buttonTitle = (button: Id, text: string): void => {
  msg1(button, "setTitle:", nsString(text));
  msg1(button, "setAccessibilityLabel:", nsString(text));
};
/** AppKit dims standard bezels when inactive; keep the product selection and
 * its contrasting title readable while the user switches to a service. */
function tintTitle(button: Id, color: string, inset = 0): void {
  const attributes = msg(cls("NSMutableDictionary"), "dictionary");
  msg2(attributes, "setObject:forKey:", nsColor(color), nsString("NSColor"));
  if (inset) {
    const paragraph = autorelease(msg(msg(cls("NSMutableParagraphStyle"), "alloc"), "init"));
    msgDouble(paragraph, "setFirstLineHeadIndent:", inset);
    msg2(attributes, "setObject:forKey:", paragraph, nsString("NSParagraphStyle"));
  }
  const title = autorelease(
    msg2(
      msg(cls("NSAttributedString"), "alloc"),
      "initWithString:attributes:",
      msg(button, "title"),
      attributes,
    ),
  );
  msg1(button, "setAttributedTitle:", title);
  msg1(button, "setAttributedAlternateTitle:", title);
}
const activate = (constraint: Id): void => {
  msgInt(constraint, "setActive:", 1);
};
const widthTo = (child: Id, parent: Id): void =>
  activate(msg1(msg(child, "widthAnchor"), "constraintEqualToAnchor:", msg(parent, "widthAnchor")));
const pin = (child: Id, edge: string, parent: Id, parentEdge: string, inset = 0): void =>
  activate(msg1Double(msg(child, edge), "constraintEqualToAnchor:constant:", msg(parent, parentEdge), inset));
const height = (view: Id, value: number): void =>
  activate(msgDouble(msg(view, "heightAnchor"), "constraintEqualToConstant:", value));
const add = (stack: Id, view: Id): void => {
  msg1(stack, "addArrangedSubview:", view);
  widthTo(view, stack);
};
function stack(): Id {
  const view = autorelease(msg(msg(cls("NSStackView"), "alloc"), "init"));
  msgInt(view, "setTranslatesAutoresizingMaskIntoConstraints:", 0);
  msgInt(view, "setOrientation:", 1);
  msgInt(view, "setAlignment:", 5);
  msgDouble(view, "setSpacing:", 10);
  return view;
}
function line(text: string, size = 12, muted = false): Id {
  const view = msg1(cls("NSTextField"), "labelWithString:", nsString(text));
  msg1(view, "setFont:", msgDouble(cls("NSFont"), "systemFontOfSize:", size));
  msg1(view, "setTextColor:", nsColor(muted ? DARK.muted : DARK.text));
  msgInt(view, "setLineBreakMode:", 5); // middle truncation keeps domain suffixes visible
  msgInt(view, "setSelectable:", 1);
  msg1(view, "setToolTip:", nsString(text));
  return view;
}
function spacer(parent: Id): void {
  const view = autorelease(msg(msg(cls("NSView"), "alloc"), "init"));
  msgInt(view, "setTranslatesAutoresizingMaskIntoConstraints:", 0);
  msg1(parent, "addArrangedSubview:", view);
}
function label(text: string, size = 13): Id {
  const view = msg1(cls("NSTextField"), "wrappingLabelWithString:", nsString(text));
  msg1(view, "setFont:", msgDouble(cls("NSFont"), "systemFontOfSize:", size));
  msgInt(view, "setSelectable:", 1);
  msg1(view, "setTextColor:", nsColor(DARK.text));
  return view;
}

/** Ordinary resizable window: browser approval never dismisses it or destroys a draft. */
export class MacosManagementWindow implements ManagementWindow {
  private window!: Id;
  private handler!: ReturnType<typeof makeHandler>;
  private profiles!: Id;
  private directory!: Id;
  private directoryCount!: Id;
  private visibleServices = 50;
  private clip!: Id;
  private resetScroll = false;
  private waveHeader!: Id;
  private connection!: Id;
  private heading!: Id;
  private review!: Id;
  private pierStatus!: Id;
  private reviewText!: Id;
  /** Both directories share one pane and one search field; each keeps its own search. */
  private directoryMode: "services" | "devices" = "devices";
  private readonly queries = { services: "", devices: "" };
  private readonly expanded = new Set<string>();
  private readonly rowViews = new Map<string, { view: Id; signature: string; tags: number[]; status: Id }>();
  private readonly rowActions = new Map<number, () => void>();
  private nextRowTag = 1000;
  private rowOrder = "";
  private get reviewDraft() {
    return this.model.publicationReview;
  }
  private set reviewDraft(value: ManagementController["publicationReview"]) {
    this.model.publicationReview = value;
  }
  private lastSection = -1;
  private result!: Id;
  private output!: Id;
  private readonly diagnosticFields: Id[] = [];
  private diagnosticNotice!: Id;
  private diagnosticEvents!: Id;
  private diagnosticRaw = false;
  private diagnosticReport = "";
  private diagnosticEventsText = "";
  private leaveExplanation!: Id;
  private readonly connectionFields = new Map<number, { value: Id; caption: string; text: string }>();
  private directoryHelp!: Id;
  private showDirectoryHelp = false;
  private readonly feedbackTimers = new Set<ReturnType<typeof setTimeout>>();
  private readonly panes: Id[] = [];
  private readonly controls = new Map<number, Id>();
  private readonly fields = new Map<string, Id>();
  private profileKeys: string[] = [];
  private profileSignature = "";
  private shownKey: string | null = null;
  private chosenService!: Id;
  private chosenPrivate!: Id;
  private chosenCertificate!: Id;
  private certificateNames: string[] = [];
  private certificateSignature = "";
  /** Per sharing page: its list, its form, and the form the native fields now show. */
  private readonly sharing = new Map<number, { list: Id; form: Id; shown?: Editor }>();
  private privateNames: string[] = [];
  private privateSignature = "";
  private names: string[] = [];
  private namesSignature = "";
  private outputText = "";
  private resultText = "";
  private confirmation: "leave" | "remove" | "private" | null = null;
  private destroyed = false;
  private updateChannel!: Id;
  private updateInitialized = false;

  constructor(
    private readonly model: ManagementController,
    private readonly openUrl: (url: string) => void,
  ) {
    withAutoreleasePool(() => {
      const words = managementWords();
      this.handler = makeHandler((tag) => this.action(tag), "WaveManagementTarget");
      const content = autorelease(msg(msg(cls("NSView"), "alloc"), "init"));
      msgInt(content, "setWantsLayer:", 1);
      msg1(msg(content, "layer"), "setBackgroundColor:", msg(nsColor(PALETTE.card), "CGColor"));
      const sidebarBackground = autorelease(msg(msg(cls("NSView"), "alloc"), "init"));
      msgInt(sidebarBackground, "setTranslatesAutoresizingMaskIntoConstraints:", 0);
      msgInt(sidebarBackground, "setWantsLayer:", 1);
      msg1(msg(sidebarBackground, "layer"), "setBackgroundColor:", msg(nsColor(DARK.sidebar), "CGColor"));
      msg1(content, "addSubview:", sidebarBackground);
      for (const edge of ["leadingAnchor", "topAnchor", "bottomAnchor"])
        pin(sidebarBackground, edge, content, edge);
      activate(msgDouble(msg(sidebarBackground, "widthAnchor"), "constraintEqualToConstant:", 216));
      const sidebar = stack();
      msgDouble(sidebar, "setSpacing:", 2);
      msg1(content, "addSubview:", sidebar);
      const wordmark = autorelease(msg(msg(cls("NSImageView"), "alloc"), "init"));
      const bytes = Buffer.from(wordmarkDarkPng, "base64");
      const data = msg2(cls("NSData"), "dataWithBytes:length:", ptr(bytes), bytes.length as unknown as Id);
      const image = autorelease(msg1(msg(cls("NSImage"), "alloc"), "initWithData:", data));
      msg1(wordmark, "setImage:", image);
      msgInt(wordmark, "setImageScaling:", 0); // proportional down, preserve the mark
      msg1(wordmark, "setAccessibilityLabel:", nsString("wavemesh"));
      height(wordmark, 43);
      add(sidebar, wordmark);
      for (const [index, entry] of navigationEntries(words).entries()) {
        const button = this.button(sidebar, entry.text, NAV_TAG + index);
        msgInt(button, "setAlignment:", 0);
        msgInt(button, "setButtonType:", 1);
        msgInt(button, "setBordered:", 0);
        msgInt(button, "setWantsLayer:", 1);
        msgDouble(msg(button, "layer"), "setCornerRadius:", 6);
      }
      const addWave = this.button(sidebar, words.addWave, 105);
      msgInt(addWave, "setAlignment:", 0);
      msgInt(addWave, "setBordered:", 0);
      tintTitle(addWave, DARK.text, 12);
      activate(msgDouble(msg(sidebar, "widthAnchor"), "constraintEqualToConstant:", 184));
      pin(sidebar, "leadingAnchor", content, "leadingAnchor", 16);
      pin(sidebar, "topAnchor", content, "topAnchor", 18);

      const root = stack();
      msgDouble(root, "setSpacing:", 10);
      msg1(content, "addSubview:", root);
      pin(root, "leadingAnchor", sidebar, "trailingAnchor", 28);
      pin(root, "trailingAnchor", content, "trailingAnchor", -24);
      pin(root, "topAnchor", content, "topAnchor", 18);
      pin(root, "bottomAnchor", content, "bottomAnchor", -20);
      this.waveHeader = stack();
      add(root, this.waveHeader);
      this.profiles = this.popup(this.waveHeader, words.wave, 1, 44);
      const connectionRow = this.actions(this.waveHeader);
      this.connection = label("");
      msg1(connectionRow, "addArrangedSubview:", this.connection);
      spacer(connectionRow);
      this.button(connectionRow, words.connect, 10);
      this.button(connectionRow, words.cancel, 11);
      this.button(connectionRow, words.details, 107);
      const titleRow = this.actions(root);
      this.heading = label(words.navigation[0] ?? "", 20);
      msg1(titleRow, "addArrangedSubview:", this.heading);
      spacer(titleRow);
      this.button(titleRow, words.refresh, 50);
      this.result = label("");
      msg1(this.result, "setAccessibilityRole:", nsString("AXStaticText"));
      add(root, this.result);

      const document = stack();
      msgDouble(document, "setSpacing:", 10);
      const scroll = autorelease(msg(msg(cls("NSScrollView"), "alloc"), "init"));
      msgInt(scroll, "setTranslatesAutoresizingMaskIntoConstraints:", 0);
      msgInt(scroll, "setDrawsBackground:", 0);
      msgInt(scroll, "setHasVerticalScroller:", 1);
      msgInt(scroll, "setAutohidesScrollers:", 1);
      const scrollDocument = flippedDocumentView();
      msg1(scrollDocument, "addSubview:", document);
      for (const edge of ["leadingAnchor", "trailingAnchor", "topAnchor", "bottomAnchor"])
        pin(document, edge, scrollDocument, edge);
      msg1(scroll, "setDocumentView:", scrollDocument);
      const clip = msg(scroll, "contentView");
      this.clip = clip;
      pin(scrollDocument, "leadingAnchor", clip, "leadingAnchor", 0);
      pin(scrollDocument, "trailingAnchor", clip, "trailingAnchor", -12);
      pin(scrollDocument, "topAnchor", clip, "topAnchor", 0);
      add(root, scroll);
      activate(msgDouble(msg(scroll, "heightAnchor"), "constraintGreaterThanOrEqualToConstant:", 220));

      const overview = this.pane(document);
      const searchRow = this.actions(overview);
      const search = autorelease(msg(msg(cls("NSSearchField"), "alloc"), "init"));
      this.target(search, 14);
      msgInt(search, "setSendsWholeSearchString:", 0);
      msgInt(search, "setSendsSearchStringImmediately:", 1);
      height(search, 30);
      msg1(searchRow, "addArrangedSubview:", search);
      this.fields.set("search", search);
      const find = this.button(searchRow, "⌘F", 16);
      msg1(find, "setAccessibilityLabel:", nsString(words.find));
      msg1(find, "setToolTip:", nsString(words.find));
      msgInt(find, "setBordered:", 0);
      msg1(find, "setKeyEquivalent:", nsString("f"));
      msgInt(find, "setKeyEquivalentModifierMask:", 1 << 20);
      const summary = this.actions(overview);
      this.directoryCount = line("", 12, true);
      msg1(summary, "addArrangedSubview:", this.directoryCount);
      spacer(summary);
      const info = this.button(summary, "", 18);
      activate(msgDouble(msg(info, "widthAnchor"), "constraintEqualToConstant:", 28));
      msgInt(info, "setBordered:", 0);
      this.buttonIcon(info, "info.circle", words.statusHelp);
      this.directoryHelp = label(words.serviceHint, 12);
      add(overview, this.directoryHelp);
      this.directory = stack();
      add(overview, this.directory);
      msgDouble(this.directory, "setSpacing:", 8);
      this.button(this.actions(overview), words.moreServices, 17);

      const join = this.pane(document);
      add(join, label(words.joinHelp));
      this.field(join, "server", words.server, "https://control.wave-mesh.net");
      const check = this.button(join, words.newWave, 21);
      msgInt(check, "setButtonType:", 3);
      const joinActions = this.actions(join);
      this.button(joinActions, words.join, 20);
      this.button(joinActions, words.cancel, 22);
      this.button(join, words.approval, 23);

      // Each sharing page is either its list or one form: "+" opens an empty
      // one, Edit the selected entry.
      const publicPane = this.pane(document);
      this.pierStatus = label("");
      add(publicPane, this.pierStatus);
      const publicList = stack();
      add(publicPane, publicList);
      this.button(this.actions(publicList), words.addService, 38);
      this.chosenService = this.popup(publicList, words.selected, 30);
      const serviceActions = this.actions(publicList);
      this.button(serviceActions, words.edit, 39);
      this.button(serviceActions, words.openService, 34);
      this.button(serviceActions, words.probe, 35);
      const publicMore = this.actions(publicList);
      this.button(publicMore, words.repair, 32);
      this.button(publicMore, words.remove, 33);
      const publicForm = stack();
      add(publicPane, publicForm);
      add(publicForm, label(words.publicHelp));
      this.field(publicForm, "name", words.name, "");
      this.field(publicForm, "target", words.target, "");
      this.field(publicForm, "port", words.port, "");
      const publicActions = this.actions(publicForm);
      this.button(publicActions, words.reviewPublish, 31);
      this.button(publicActions, words.dismiss, 41);
      this.review = stack();
      add(publicForm, this.review);
      add(this.review, label(words.publishReview, 18));
      this.reviewText = label("");
      add(this.review, this.reviewText);
      const reviewActions = this.actions(this.review);
      this.button(reviewActions, words.publish, 36);
      this.button(reviewActions, words.dismiss, 37);
      this.sharing.set(2, { list: publicList, form: publicForm });

      const certificates = this.pane(document);
      const certificateList = stack();
      add(certificates, certificateList);
      this.button(this.actions(certificateList), words.addCertificate, 42);
      this.chosenCertificate = this.popup(certificateList, words.certificate, 46);
      this.button(this.actions(certificateList), words.renew, 44);
      const certificateForm = stack();
      add(certificates, certificateForm);
      add(certificateForm, label(words.certHelp));
      this.field(certificateForm, "certificate", words.certificate, "");
      const certificateActions = this.actions(certificateForm);
      this.button(certificateActions, words.requestCertificate, 40);
      this.button(certificateActions, words.dismiss, 43);
      this.sharing.set(3, { list: certificateList, form: certificateForm });

      const privatePane = this.pane(document);
      const privateList = stack();
      add(privatePane, privateList);
      this.button(this.actions(privateList), words.addService, 65);
      this.chosenPrivate = this.popup(privateList, words.name, 60);
      const privateMore = this.actions(privateList);
      this.button(privateMore, words.edit, 66);
      this.button(privateMore, words.openService, 63);
      this.button(privateMore, words.probe, 64);
      this.button(this.actions(privateList), words.removePrivate, 62);
      const privateForm = stack();
      add(privatePane, privateForm);
      add(privateForm, label(words.privateHelp));
      this.field(privateForm, "private-name", words.name, "");
      this.field(privateForm, "private-target", words.target, "");
      const privateActions = this.actions(privateForm);
      this.button(privateActions, words.savePrivate, 61);
      this.button(privateActions, words.dismiss, 67);
      this.sharing.set(4, { list: privateList, form: privateForm });

      const updates = this.pane(document);
      add(updates, label(words.thisMac, 16));
      add(updates, label(words.updateHelp));
      this.updateChannel = this.popup(updates, words.updateChannel, 70);
      for (const name of [words.serverDefault, "stable", "insiders", "develop"])
        msg1(this.updateChannel, "addItemWithTitle:", nsString(name));
      msgInt(this.button(updates, words.autoUpdate, 71), "setButtonType:", 3);
      this.button(this.actions(updates), words.saveUpdate, 72);
      this.button(this.actions(updates), words.installUpdate, 73);

      const diagnostics = this.pane(document);
      add(diagnostics, label(words.diagnosticSummary, 16));
      for (const caption of [
        words.localDaemon,
        words.tunnel,
        words.paths,
        words.relayConnection,
        words.lastSnapshot,
      ]) {
        const row = this.formRow(diagnostics, caption, 160);
        const value = label("");
        msg1(value, "setAccessibilityLabel:", nsString(caption));
        msg1(row, "addArrangedSubview:", value);
        activate(
          msg1Double(
            msg(value, "widthAnchor"),
            "constraintEqualToAnchor:constant:",
            msg(row, "widthAnchor"),
            -170,
          ),
        );
        this.diagnosticFields.push(value);
      }
      this.diagnosticNotice = label("");
      add(diagnostics, this.diagnosticNotice);
      add(diagnostics, label(words.diagnosticScope, 12));
      this.button(this.actions(diagnostics), words.copyDiagnostics, 130);
      add(diagnostics, label(words.logs, 16));
      add(diagnostics, label(words.eventScope, 12));
      msgInt(this.button(this.actions(diagnostics), words.rawEvents, 131), "setButtonType:", 3);
      this.diagnosticEvents = label("");
      add(diagnostics, this.diagnosticEvents);
      const details = this.pane(document);
      add(details, label(words.deviceIdentity, 16));
      for (const [index, caption] of [
        words.deviceName,
        words.dnsName,
        words.ipv4,
        words.ipv6,
        words.server,
      ].entries()) {
        const row = this.formRow(details, caption, 120);
        const value = label(words.unavailableValue);
        msg1(value, "setAccessibilityLabel:", nsString(caption));
        msg1(row, "addArrangedSubview:", value);
        // Fill the available value column while keeping copy targets aligned.
        activate(
          msg1Double(
            msg(value, "widthAnchor"),
            "constraintEqualToAnchor:constant:",
            msg(row, "widthAnchor"),
            -170,
          ),
        );
        const tag = 120 + index;
        const copy = this.button(row, "", tag);
        activate(msgDouble(msg(copy, "widthAnchor"), "constraintEqualToConstant:", 30));
        msgInt(copy, "setBordered:", 0);
        this.buttonIcon(copy, "doc.on.doc", `${words.copy}: ${caption}`);
        this.connectionFields.set(tag, { value, caption, text: "" });
      }
      this.button(this.actions(details), words.openControl, 12);
      const separator = autorelease(msg(msg(cls("NSBox"), "alloc"), "init"));
      msgInt(separator, "setBoxType:", 2);
      height(separator, 1);
      add(details, separator);
      add(details, label(words.connectionRemoval, 16));
      add(details, label(words.disconnectHelp, 12));
      this.leaveExplanation = label(words.leaveHelp);
      add(details, this.leaveExplanation);
      const leaveActions = this.actions(details);
      const leave = this.button(leaveActions, words.leave, 13);
      msg1(leave, "setContentTintColor:", nsColor(DARK.danger));
      this.button(leaveActions, words.dismiss, 109);

      this.output = label("");
      add(document, this.output);

      const controller = autorelease(msg(msg(cls("NSViewController"), "alloc"), "init"));
      msg1(controller, "setView:", content);
      this.window = msg1(cls("NSWindow"), "windowWithContentViewController:", controller);
      msg(this.window, "retain");
      msgInt(this.window, "setReleasedWhenClosed:", 0);
      msgInt(this.window, "setStyleMask:", 1 | 2 | 4 | 8);
      msg1(this.window, "setTitle:", nsString("wavemesh"));
      msg1(this.window, "setBackgroundColor:", nsColor(PALETTE.card));
      const display = mainDisplaySize();
      msgSize(
        this.window,
        "setContentMinSize:",
        Math.min(820, display.width - 48),
        Math.min(520, display.height - 100),
      );
      msgSize(
        this.window,
        "setContentSize:",
        Math.min(1040, display.width - 64),
        Math.min(700, display.height - 140),
      );
      // Native controls respect contrast, keyboard navigation and VoiceOver.
      msg1(
        this.window,
        "setAppearance:",
        msg1(cls("NSAppearance"), "appearanceNamed:", nsString("NSAppearanceNameDarkAqua")),
      );
      msg(this.window, "center");
      this.update();
    });
  }

  private actions(parent: Id): Id {
    const row = stack();
    msgInt(row, "setOrientation:", 0);
    msgInt(row, "setAlignment:", 10);
    add(parent, row);
    return row;
  }
  private pane(parent: Id): Id {
    const view = stack();
    add(parent, view);
    this.panes.push(view);
    msgInt(view, "setHidden:", 1);
    return view;
  }
  private target(view: Id, tag: number): void {
    msgInt(view, "setTag:", tag);
    msg1(view, "setTarget:", this.handler.instance);
    msg1(view, "setAction:", sel("onSelect:"));
  }
  private button(parent: Id, title: string, tag: number): Id {
    const button = msg3(
      cls("NSButton"),
      "buttonWithTitle:target:action:",
      nsString(title),
      this.handler.instance,
      sel("onSelect:"),
    );
    this.target(button, tag);
    msg1(button, "setAccessibilityLabel:", nsString(title));
    if ([20, 31, 36, 38, 40, 42, 61, 65].includes(tag))
      msg1(button, "setBezelColor:", nsColor(DARK.actionFill));
    height(button, 28);
    if (Number(msg(parent, "orientation")) === 0) msg1(parent, "addArrangedSubview:", button);
    else add(parent, button);
    this.controls.set(tag, button);
    return button;
  }
  private popup(parent: Id, title: string, tag: number, captionWidth = 180): Id {
    const row = this.formRow(parent, title, captionWidth);
    const popup = autorelease(msg(msg(cls("NSPopUpButton"), "alloc"), "init"));
    this.target(popup, tag);
    msg1(popup, "setAccessibilityLabel:", nsString(title));
    height(popup, 28);
    msg1(row, "addArrangedSubview:", popup);
    return popup;
  }
  private field(parent: Id, key: string, title: string, value: string): void {
    const row = this.formRow(parent, title);
    const field = autorelease(msg(msg(cls("NSTextField"), "alloc"), "init"));
    msgInt(field, "setEditable:", 1);
    msgInt(field, "setSelectable:", 1);
    msgInt(field, "setBezeled:", 1);
    msg1(field, "setStringValue:", nsString(value));
    msg1(field, "setAccessibilityLabel:", nsString(title));
    msg1(field, "setTextColor:", nsColor(DARK.text));
    height(field, 28);
    msg1(row, "addArrangedSubview:", field);
    this.fields.set(key, field);
  }
  private formRow(parent: Id, title: string, captionWidth = 180): Id {
    const row = stack();
    msgInt(row, "setOrientation:", 0);
    msgInt(row, "setAlignment:", 10);
    const caption = label(title);
    activate(msgDouble(msg(caption, "widthAnchor"), "constraintEqualToConstant:", captionWidth));
    msg1(row, "addArrangedSubview:", caption);
    add(parent, row);
    return row;
  }
  private read(key: string): string {
    return textOf(this.fields.get(key) as Id);
  }
  private write(key: string, value: string): void {
    msg1(this.fields.get(key) as Id, "setStringValue:", nsString(value));
  }
  private saveDraft(): void {
    const draftOf = (section: number) => this.sharing.get(section)?.shown?.draft;
    const exposed = draftOf(2),
      certificate = draftOf(3),
      local = draftOf(4);
    if (exposed) {
      exposed.name = this.read("name");
      exposed.localUrl = this.read("target");
      exposed.port = this.read("port");
    }
    if (certificate) certificate.name = this.read("certificate");
    if (local) {
      local.name = this.read("private-name");
      local.localUrl = this.read("private-target");
    }
  }

  /** Lists or forms, and a form's values once when it is opened, never on a push. */
  private showEditors(key: string | null): void {
    const words = managementWords();
    for (const [section, page] of this.sharing) {
      const editor = this.model.editor(key, section);
      msgInt(page.list, "setHidden:", editor ? 1 : 0);
      msgInt(page.form, "setHidden:", editor ? 0 : 1);
      if (page.shown === editor) continue;
      page.shown = editor;
      const name = section === 2 ? "name" : section === 3 ? "certificate" : "private-name";
      this.write(name, editor?.draft.name ?? "");
      msgInt(this.fields.get(name) as Id, "setEnabled:", editor && editor.original !== null ? 0 : 1);
      if (section !== 3)
        this.write(section === 2 ? "target" : "private-target", editor?.draft.localUrl ?? "");
      if (section === 2) this.write("port", editor?.draft.port ?? "");
      if (section === 4)
        buttonTitle(
          this.controls.get(61) as Id,
          editor && editor.original !== null ? words.saveChanges : words.savePrivate,
        );
    }
  }

  private action(tag: number): void {
    if (this.destroyed) return;
    withAutoreleasePool(() => {
      this.saveDraft();
      if (tag >= 1000) {
        this.rowActions.get(tag)?.();
        queueMicrotask(() => this.update());
        return;
      }
      const connectionField = this.connectionFields.get(tag);
      if (connectionField?.text) {
        this.copyValue(
          this.controls.get(tag) as Id,
          connectionField.text,
          `${managementWords().copy}: ${connectionField.caption}`,
        );
        return;
      }
      if (tag === 130 && this.diagnosticReport) {
        this.copyValue(
          this.controls.get(130) as Id,
          this.diagnosticReport,
          managementWords().copyDiagnostics,
        );
        return;
      }
      if (tag === 131) this.diagnosticRaw = Number(msg(this.controls.get(131) as Id, "state")) === 1;
      const key = this.model.selected;
      const profile = this.model.profile;
      const name = this.names[Number(msg(this.chosenService, "indexOfSelectedItem"))];
      const certificateName =
        this.certificateNames[Number(msg(this.chosenCertificate, "indexOfSelectedItem"))];
      const privateName = this.privateNames[Number(msg(this.chosenPrivate, "indexOfSelectedItem"))];
      if (tag !== 13 && tag !== 33 && tag !== 62) this.confirmation = null;
      if (tag === 1)
        this.model.selected = this.profileKeys[Number(msg(this.profiles, "indexOfSelectedItem"))] ?? null;
      const page = navigationEntries(managementWords())[tag - NAV_TAG]?.section;
      if (page !== undefined) this.model.section = page;
      if (tag === 105) this.model.section = 1;
      if (tag === 107) this.model.section = this.model.section === 7 ? this.model.directory : 7;
      if (tag === 14) this.visibleServices = 50;
      if (tag === 17) this.visibleServices += 50;
      if (tag === 18) this.showDirectoryHelp = !this.showDirectoryHelp;
      if (tag === 16) {
        this.model.section = this.model.directory;
        msg1(this.window, "makeFirstResponder:", this.fields.get("search") as Id);
      }
      if (tag === 37) this.reviewDraft = null;
      if (tag === 20) {
        const server = this.read("server");
        void this.model
          .join(server, Number(msg(this.controls.get(21) as Id, "state")) === 1)
          .then((joined) => {
            if (!joined || this.destroyed) return;
            withAutoreleasePool(() => {
              if (this.read("server") !== server) return;
              this.write("server", "https://control.wave-mesh.net");
              msgInt(this.controls.get(21) as Id, "setState:", 0);
            });
          });
      }
      if (key && [41, 43, 67].includes(tag)) this.model.closeEditor(key);
      if (tag === 12 && profile) this.openUrl(profile.controlUrl);
      const joining = this.model.joiningProfile;
      if (tag === 22 && joining && !this.model.tray.unreachable) {
        const joiningKey = profileKeyOf(joining);
        void this.model.command(`${joiningKey}:cancel`, { command: "down", controlUrl: joiningKey });
      }
      if (tag === 23 && joining?.authUrl) this.openUrl(joining.authUrl);
      if (!this.model.tray.unreachable) {
        if (tag === 72) {
          const channels = [null, "stable", "insiders", "develop"] as const;
          void this.model.command("device", {
            command: "update",
            channel: channels[Number(msg(this.updateChannel, "indexOfSelectedItem"))] ?? null,
            autoUpdate: Number(msg(this.controls.get(71) as Id, "state")) === 1,
          });
        }
        if (tag === 73)
          void this.model.command("device", { command: "update", install: true }, 15 * 60 * 1000);
        if (tag === 50 && this.model.section === 5) void this.model.refreshDevice();
      }
      if (key && !this.model.tray.unreachable) {
        if (tag === 10)
          void this.model.command(
            key,
            { command: profile?.state === "up" ? "down" : "up", controlUrl: key },
            15 * 60 * 1000,
          );
        if (tag === 11) void this.model.command(`${key}:cancel`, { command: "down", controlUrl: key });
        if (tag === 13) {
          if (this.confirmation === "leave") {
            this.confirmation = null;
            void this.model.command(key, { command: "logout", controlUrl: key });
          } else {
            this.confirmation = "leave";
          }
        }
        if ([38, 42, 65].includes(tag)) this.model.startNew(key);
        if (tag === 39 && name) this.model.startEdit(key, name);
        if (tag === 66 && privateName) this.model.startEdit(key, privateName);
        if (tag === 44 && certificateName) void this.model.certificate(key, certificateName);
        if (tag === 31) this.model.reviewPublication(key);
        if (tag === 36) void this.model.publishReviewed(key);
        if (tag === 32 && name) {
          const service = this.model.piers.get(key)?.list.names.find((n) => n.name === name);
          if (service) void this.model.certificate(key, service.dnsName);
        }
        if (tag === 33 && name) {
          if (this.confirmation === "remove") {
            this.confirmation = null;
            void this.model.remove(key, name);
          } else this.confirmation = "remove";
        }
        if (tag === 40) void this.model.certificate(key, this.read("certificate"));
        if (tag === 34 && name) {
          const service = this.model.piers.get(key)?.list.names.find((n) => n.name === name);
          if (service) this.openUrl(`https://${service.dnsName}`);
        }
        if (tag === 35 && name)
          void this.model.command(key, { command: "probe-service", controlUrl: key, name, scope: "public" });
        if (tag === 64 && privateName)
          void this.model.command(key, {
            command: "probe-service",
            controlUrl: key,
            name: privateName,
            scope: "private",
          });
        if (tag === 61) void this.model.savePrivate(key);
        if (tag === 62 && privateName) {
          if (this.confirmation === "private") {
            this.confirmation = null;
            void this.model.serve(key, privateName);
          } else this.confirmation = "private";
        }
        if (tag === 63 && privateName) {
          const service = this.model.localServices.get(key)?.find((n) => n.name === privateName);
          if (service?.url) this.openUrl(service.url);
        }
        if (tag === 50 && this.model.section !== 5)
          void ([DEVICES, SERVICES, 6, 7].includes(this.model.section)
            ? this.model.refreshDevice()
            : this.model.section === 4
              ? this.model.refreshLocal(key)
              : this.model.refresh(key));
      }
      queueMicrotask(() => this.update());
    });
  }

  update(): void {
    if (this.destroyed || !Number(msg(this.window, "isVisible"))) return;
    this.prepare();
  }

  /** Apply the latest model once before opening; hidden pushes never touch widgets. */
  prepare(): void {
    if (this.destroyed) return;
    withAutoreleasePool(() => this.render());
  }

  private render(): void {
    const words = managementWords();
    this.model.sync();
    const profiles = this.model.tray.status?.profiles ?? [];
    const signature = JSON.stringify(profiles.map((p) => [profileKeyOf(p), profileName(p)]));
    if (signature !== this.profileSignature) {
      this.profileSignature = signature;
      this.profileKeys = profiles.map(profileKeyOf);
      msg(this.profiles, "removeAllItems");
      for (const [index, profile] of profiles.entries())
        msg1(this.profiles, "addItemWithTitle:", nsString(`${index + 1}. ${profileName(profile)}`));
    }
    const key = this.model.selected;
    if (key !== this.shownKey) {
      this.visibleServices = 50;
      this.resetScroll = true;
      this.shownKey = key;
      this.confirmation = null;
      this.reviewDraft = null;
    }
    this.showEditors(key);
    msgInt(this.profiles, "selectItemAtIndex:", key ? this.profileKeys.indexOf(key) : -1);
    if (this.lastSection !== this.model.section) {
      this.resetScroll = true;
      this.lastSection = this.model.section;
      this.confirmation = null;
      this.reviewDraft = null;
    }
    const mode = this.model.directory === SERVICES ? "services" : "devices";
    if (mode !== this.directoryMode) {
      this.queries[this.directoryMode] = this.read("search");
      this.directoryMode = mode;
      this.visibleServices = 50;
      this.write("search", this.queries[mode]);
    }
    const search = this.fields.get("search") as Id;
    const searchLabel = nsString(mode === "services" ? words.searchServices : words.searchDevices);
    msg1(search, "setPlaceholderString:", searchLabel);
    msg1(search, "setAccessibilityLabel:", searchLabel);
    const directoryOpen = this.model.section === DEVICES || this.model.section === SERVICES;
    // Panes are indexed by section; both directories are the first one.
    const shownPane = directoryOpen ? 0 : this.model.section;
    this.panes.forEach((pane, index) => {
      msgInt(pane, "setHidden:", index === shownPane ? 0 : 1);
    });
    for (const [index, entry] of navigationEntries(words).entries()) {
      const selected = !entry.group && entry.section === this.model.navigationPage;
      const button = this.controls.get(NAV_TAG + index) as Id;
      msgInt(button, "setState:", selected ? 1 : 0);
      msg1(button, "setContentTintColor:", nsColor(selected ? DARK.onSelection : DARK.text));
      msg1(
        msg(button, "layer"),
        "setBackgroundColor:",
        msg(nsColor(selected ? DARK.selection : DARK.sidebar), "CGColor"),
      );
      tintTitle(button, selected ? DARK.onSelection : DARK.text, entry.nested ? 26 : 12);
    }
    const editor = this.model.editor(key);
    const title = !editor
      ? pageTitle(this.model.section, words)
      : editor.original !== null
        ? words.editTitle(editor.original)
        : this.model.section === 3
          ? words.newCertificateTitle
          : words.newServiceTitle;
    msg1(this.heading, "setStringValue:", nsString(title));
    buttonTitle(
      this.controls.get(107) as Id,
      this.model.section !== 7
        ? words.details
        : mode === "services"
          ? words.backToServices
          : words.backToDevices,
    );
    msgInt(this.leaveExplanation, "setHidden:", this.confirmation === "leave" ? 0 : 1);
    msgInt(this.controls.get(109) as Id, "setHidden:", this.confirmation === "leave" ? 0 : 1);
    msgInt(this.waveHeader, "setHidden:", [1, 5].includes(this.model.section) ? 1 : 0);
    msgInt(this.review, "setHidden:", this.reviewDraft ? 0 : 1);
    if (this.reviewDraft) {
      const review = this.reviewDraft;
      const zone = this.model.piers.get(review.key)?.list.zone;
      msg1(
        this.reviewText,
        "setStringValue:",
        nsString(
          [
            words.publicAudience,
            `${words.wave}: ${this.model.profile ? profileName(this.model.profile) : review.key}`,
            `${words.name}: ${review.name}`,
            `${words.target}: ${review.localUrl}`,
            `${words.port}: ${review.port}`,
            ...(zone ? [`${words.publicAddress}: https://${review.name}.${zone}`] : [words.unknown]),
          ].join("\n"),
        ),
      );
    }
    const profile = this.model.profile;
    if (this.model.section === 7) {
      const values = [
        profile?.self?.hostname,
        profile?.self?.dnsName,
        profile?.self?.ipv4,
        profile?.self?.ipv6,
        profile?.controlUrl,
      ];
      for (const [index, value] of values.entries()) {
        const field = this.connectionFields.get(120 + index);
        if (!field) continue;
        const text = value ?? "";
        if (field.text !== text) {
          field.text = text;
          msg1(field.value, "setStringValue:", nsString(text || words.unavailableValue));
          msg1(field.value, "setToolTip:", nsString(text));
          this.buttonIcon(
            this.controls.get(120 + index) as Id,
            "doc.on.doc",
            `${words.copy}: ${field.caption}`,
          );
        }
        msgInt(this.controls.get(120 + index) as Id, "setEnabled:", text ? 1 : 0);
      }
    }
    const blocked = !!this.model.tray.unreachable;
    if (this.model.section === 6) {
      const diagnostic = diagnosticView(profile, {
        unavailable: blocked,
        receivedAt: this.model.tray.receivedAt,
        version: this.model.tray.status?.daemon?.version,
      });
      diagnostic.rows.forEach(([, value], index) => {
        msg1(this.diagnosticFields[index] as Id, "setStringValue:", nsString(value));
      });
      msg1(this.diagnosticNotice, "setStringValue:", nsString(diagnostic.notice ?? ""));
      msgInt(this.diagnosticNotice, "setHidden:", diagnostic.notice ? 0 : 1);
      this.diagnosticReport = diagnostic.report;
      msgInt(this.controls.get(130) as Id, "setEnabled:", profile ? 1 : 0);
      msgInt(this.controls.get(131) as Id, "setEnabled:", diagnostic.events.length ? 1 : 0);
      const events = diagnostic.events.length
        ? this.diagnosticRaw
          ? diagnostic.events.join("\n")
          : summarizeEvents(diagnostic.events).join("\n\n")
        : words.noEvents;
      if (events !== this.diagnosticEventsText) {
        this.diagnosticEventsText = events;
        msg1(this.diagnosticEvents, "setStringValue:", nsString(events));
      }
    }
    const connecting = ["starting", "waiting-for-approval"].includes(profile?.state ?? "");
    msg1(
      this.connection,
      "setTextColor:",
      nsColor(
        blocked ? DARK.muted : connecting ? DARK.warning : profile?.state === "up" ? DARK.success : DARK.text,
      ),
    );
    msg1(
      this.connection,
      "setStringValue:",
      nsString(
        blocked
          ? words.unknownReachability
          : connecting
            ? words.working
            : `${profile?.state === "up" ? words.connected : words.disconnected}${profile?.self?.ipv4 ? ` · ${profile.self.ipv4}` : ""}`,
      ),
    );
    msgInt(this.controls.get(11) as Id, "setHidden:", connecting ? 0 : 1);
    msgInt(this.controls.get(10) as Id, "setHidden:", connecting ? 1 : 0);
    const busy =
      this.model.section === 5
        ? this.model.tray.pending.has("device")
        : !!key && this.model.tray.pending.has(key);
    for (const tag of [10, 13, 31, 32, 33, 36, 38, 40, 42, 50, 61, 65])
      msgInt(this.controls.get(tag) as Id, "setEnabled:", key && !blocked && !busy ? 1 : 0);
    msgInt(
      this.controls.get(20) as Id,
      "setEnabled:",
      !blocked && !this.model.tray.pending.has("join") ? 1 : 0,
    );
    msgInt(
      this.controls.get(11) as Id,
      "setEnabled:",
      !blocked && ["starting", "waiting-for-approval"].includes(profile?.state ?? "") ? 1 : 0,
    );
    msgInt(this.controls.get(12) as Id, "setEnabled:", profile ? 1 : 0);
    msgInt(this.controls.get(22) as Id, "setEnabled:", !blocked && this.model.joiningProfile ? 1 : 0);
    msgInt(this.controls.get(23) as Id, "setEnabled:", this.model.joiningProfile?.authUrl ? 1 : 0);
    buttonTitle(this.controls.get(10) as Id, profile?.state === "up" ? words.disconnect : words.connect);
    buttonTitle(
      this.controls.get(13) as Id,
      this.confirmation === "leave" ? words.confirmLeave : words.leave,
    );
    buttonTitle(
      this.controls.get(33) as Id,
      this.confirmation === "remove" ? words.confirmRemove : words.remove,
    );
    buttonTitle(
      this.controls.get(62) as Id,
      this.confirmation === "private" ? words.confirmPrivate : words.removePrivate,
    );

    const cache = key ? this.model.piers.get(key) : undefined;
    const pierStatus = !cache
      ? words.unknown
      : !cache.list.pier
        ? words.noPier
        : !cache.list.allowed
          ? words.notAllowed
          : "";
    msg1(this.pierStatus, "setStringValue:", nsString(pierStatus));
    msgInt(this.pierStatus, "setHidden:", pierStatus ? 0 : 1);
    if (!cache?.list.allowed || !cache.list.pier)
      for (const tag of [31, 36, 38]) msgInt(this.controls.get(tag) as Id, "setEnabled:", 0);
    const updater = this.model.tray.status?.daemon?.update;
    if (updater && !this.updateInitialized) {
      this.updateInitialized = true;
      msgInt(
        this.updateChannel,
        "selectItemAtIndex:",
        [null, "stable", "insiders", "develop"].indexOf(updater.wish),
      );
      msgInt(this.controls.get(71) as Id, "setState:", updater.autoUpdate ? 1 : 0);
    }
    msgInt(
      this.controls.get(72) as Id,
      "setEnabled:",
      updater && !blocked && !this.model.tray.pending.has("device") ? 1 : 0,
    );
    msgInt(
      this.controls.get(73) as Id,
      "setEnabled:",
      updater?.available &&
        updater.state !== "unavailable" &&
        updater.state !== "installing" &&
        !blocked &&
        !this.model.tray.pending.has("device")
        ? 1
        : 0,
    );
    if (this.model.section === 5)
      msgInt(this.controls.get(50) as Id, "setEnabled:", !blocked && !busy ? 1 : 0);
    const namesSignature = JSON.stringify([key, cache?.list.names.map((n) => [n.name, n.dnsName])]);
    if (namesSignature !== this.namesSignature) {
      this.namesSignature = namesSignature;
      const selected = this.names[Number(msg(this.chosenService, "indexOfSelectedItem"))];
      this.names = cache?.list.names.map((n) => n.name) ?? [];
      msg(this.chosenService, "removeAllItems");
      for (const entry of cache?.list.names ?? [])
        msg1(this.chosenService, "addItemWithTitle:", nsString(entry.dnsName));
      if (selected && this.names.includes(selected))
        msgInt(this.chosenService, "selectItemAtIndex:", this.names.indexOf(selected));
    }
    for (const tag of [32, 33, 34, 35, 39])
      msgInt(
        this.controls.get(tag) as Id,
        "setEnabled:",
        !blocked && !busy && Number(msg(this.chosenService, "indexOfSelectedItem")) >= 0 ? 1 : 0,
      );
    const privateServices = key ? (this.model.localServices.get(key) ?? []) : [];
    const privateSignature = JSON.stringify([key, privateServices.map((s) => [s.name, s.url])]);
    if (privateSignature !== this.privateSignature) {
      this.privateSignature = privateSignature;
      const selected = this.privateNames[Number(msg(this.chosenPrivate, "indexOfSelectedItem"))];
      this.privateNames = privateServices.map((s) => s.name);
      msg(this.chosenPrivate, "removeAllItems");
      for (const service of privateServices)
        msg1(this.chosenPrivate, "addItemWithTitle:", nsString(service.url ?? service.name));
      if (selected && this.privateNames.includes(selected))
        msgInt(this.chosenPrivate, "selectItemAtIndex:", this.privateNames.indexOf(selected));
    }
    for (const tag of [62, 63, 64, 66])
      msgInt(
        this.controls.get(tag) as Id,
        "setEnabled:",
        !blocked && !busy && Number(msg(this.chosenPrivate, "indexOfSelectedItem")) >= 0 ? 1 : 0,
      );
    const ownCertificates = key ? this.model.certificatesFor(key) : [];
    const certificateSignature = JSON.stringify([key, ownCertificates.map((c) => c.name)]);
    if (certificateSignature !== this.certificateSignature) {
      this.certificateSignature = certificateSignature;
      const selected = this.certificateNames[Number(msg(this.chosenCertificate, "indexOfSelectedItem"))];
      this.certificateNames = ownCertificates.map((c) => c.name);
      msg(this.chosenCertificate, "removeAllItems");
      for (const name of this.certificateNames)
        msg1(this.chosenCertificate, "addItemWithTitle:", nsString(name));
      if (selected && this.certificateNames.includes(selected))
        msgInt(this.chosenCertificate, "selectItemAtIndex:", this.certificateNames.indexOf(selected));
    }
    msgInt(
      this.controls.get(44) as Id,
      "setEnabled:",
      !blocked && !busy && Number(msg(this.chosenCertificate, "indexOfSelectedItem")) >= 0 ? 1 : 0,
    );
    if (!this.model.supports("private-services"))
      for (const tag of [61, 62, 63, 64, 65, 66]) msgInt(this.controls.get(tag) as Id, "setEnabled:", 0);
    if (!this.model.supports("service-probe"))
      for (const tag of [35, 64]) msgInt(this.controls.get(tag) as Id, "setEnabled:", 0);
    const result = blocked
      ? `${this.model.tray.unreachable === "denied" ? t().denied : this.model.tray.unreachable === "no-daemon" ? t().noDaemon : t().unreachable}${this.model.tray.status ? ` — ${words.stale}` : ""}`
      : busy || (this.model.section === 1 && this.model.tray.pending.has("join"))
        ? words.working
        : ((this.model.resultSections.get("device") === this.model.section &&
          [DEVICES, SERVICES, 6, 7].includes(this.model.section)
            ? this.model.results.get("device")
            : this.model.section === 1
              ? this.model.results.get("join")
              : this.model.section === 5
                ? this.model.results.get("device")
                : key && this.model.resultSections.get(key) === this.model.section
                  ? this.model.results.get(key)
                  : "") ?? "");
    if (result !== this.resultText) {
      this.resultText = result;
      msg1(this.result, "setStringValue:", nsString(result.split("\n")[0]?.slice(0, 180) ?? ""));
    }

    msgInt(this.result, "setHidden:", result ? 0 : 1);
    if (profile && key) {
      const alive = new Set(
        [profile.self?.ipv4, ...profile.peers.map((peer) => peer.ipv4)]
          .filter(Boolean)
          .map((ip) => `${key}/${ip}`),
      );
      for (const expanded of this.expanded)
        if (expanded.startsWith(`${key}/`) && !alive.has(expanded)) this.expanded.delete(expanded);
    }
    if (directoryOpen)
      this.renderDirectory(
        directoryRows(profile, this.directoryMode, this.read("search"), this.expanded, blocked),
      );
    buttonTitle(
      this.controls.get(50) as Id,
      this.model.section === 2 && !cache ? words.checkPier : words.refresh,
    );
    let output = words.empty;
    if (profile && key) {
      // An open form stands alone; the entries belong to the list.
      if (directoryOpen || editor) {
        output = "";
      } else if (this.model.section === 7) {
        output = readNotice(profile, locale()) ?? "";
      } else if (this.model.section === 6) {
        output = "";
      } else if (this.model.section === 2) {
        output = cache
          ? [
              words.age(new Date(cache.checkedAt).toLocaleString()),
              cache.list.zone,
              !cache.list.pier ? words.noPier : !cache.list.allowed ? words.notAllowed : "",
              ...cache.list.names.map((n) =>
                [
                  n.dnsName,
                  n.localUrl,
                  words.state[n.state],
                  n.detail,
                  n.state === "listening" ? words.localOnly : null,
                  n.firewall?.command,
                ]
                  .filter(Boolean)
                  .join("\n"),
              ),
            ].join("\n\n")
          : words.unknown;
      } else if (this.model.section === 3) {
        const certificates = this.model.certificatesFor(key);
        output = certificates.length
          ? certificates
              .map(
                (c) =>
                  `${c.name}\n${words.expires}: ${c.notAfter}\n${words.renews}: ${c.renewAt}\n${c.chainPath}`,
              )
              .join("\n\n")
          : words.noCertificates;
      } else if (this.model.section === 4) {
        output = !this.model.supports("private-services")
          ? words.updateRequired
          : privateServices.length
            ? privateServices
                .map((s) =>
                  [s.url ?? s.name, s.localUrl, words.privateState[s.state], s.detail]
                    .filter(Boolean)
                    .join("\n"),
                )
                .join("\n\n")
            : words.noOwnServices;
      } else output = this.model.joiningProfile?.authUrl ?? words.joinHelp;
    }
    if (this.model.section === 5)
      output = [
        `${words.currentVersion}: ${this.model.tray.status?.daemon?.version ?? "—"}`,
        updater ? `${words.availableVersion}: ${updater.available ?? "—"}` : words.noUpdater,
        updater ? readNotice(updater, locale()) : null,
        updater?.scheduledAt ? `${words.scheduled}: ${new Date(updater.scheduledAt).toLocaleString()}` : null,
        words.assignedChannels,
        ...(updater?.channels.map((entry) => `${entry.controlUrl}: ${entry.channel}`) ?? []),
      ]
        .filter(Boolean)
        .join("\n\n");
    if (result.includes("\n") || result.length > 180) output = `${result}\n\n${output}`;
    msgInt(this.output, "setHidden:", output ? 0 : 1);
    if (output !== this.outputText) {
      this.outputText = output;
      msg1(this.output, "setStringValue:", nsString(output));
    }
    if (this.resetScroll) {
      msg(msg(this.window, "contentView"), "layoutSubtreeIfNeeded");
      msgSize(this.clip, "scrollToPoint:", 0, 0);
      this.resetScroll = false;
    }
  }

  /** Keyed native rows: heartbeat/RTT changes never replace focused controls. */
  private renderDirectory(rows: DirectoryRow[]): void {
    const words = managementWords();
    msgInt(this.directoryHelp, "setHidden:", this.showDirectoryHelp ? 0 : 1);
    const total = rows.length;
    if (this.directoryMode === "services") rows = rows.slice(0, this.visibleServices);
    msgInt(this.controls.get(17) as Id, "setHidden:", rows.length < total ? 0 : 1);
    msgInt(this.directoryCount, "setHidden:", this.directoryMode === "services" ? 0 : 1);
    msg1(this.directoryCount, "setStringValue:", nsString(words.showing(rows.length, total)));
    const desired = rows.length
      ? rows
      : [
          {
            key: "empty",
            title: this.read("search")
              ? words.noMatches
              : this.directoryMode === "services"
                ? words.noServices
                : words.noDevices,
            detail: "",
            status: "",
            copy: "",
          },
        ];
    // Path changes update only their label. The row's controls keep focus.
    const structureOf = (row: DirectoryRow) => JSON.stringify({ ...row, status: "" });
    for (const row of desired) {
      const existing = this.rowViews.get(row.key);
      if (existing) msg1(existing.status, "setStringValue:", nsString(row.status));
    }
    const order = JSON.stringify(desired.map(structureOf));
    if (order === this.rowOrder) return;
    this.rowOrder = order;
    const retained = new Set(desired.map((r) => r.key));
    for (const [key, row] of this.rowViews) {
      msg1(this.directory, "removeArrangedSubview:", row.view);
      msg(row.view, "removeFromSuperview");
      if (
        !retained.has(key) ||
        row.signature !== structureOf(desired.find((r) => r.key === key) as DirectoryRow)
      ) {
        msg(row.view, "release");
        for (const tag of row.tags) {
          this.rowActions.delete(tag);
          this.controls.delete(tag);
        }
        this.rowViews.delete(key);
      }
    }
    for (const row of desired) {
      let stored = this.rowViews.get(row.key);
      if (!stored) {
        const view = stack();
        msg(view, "retain");
        const tags: number[] = [];
        msgDouble(view, "setSpacing:", 8);
        const heading = this.actions(view);
        const description = stack();
        msgDouble(description, "setSpacing:", 3);
        msg1(heading, "addArrangedSubview:", description);
        const machine = stack();
        msgDouble(machine, "setSpacing:", 3);
        msg1(heading, "addArrangedSubview:", machine);
        activate(msgDouble(msg(machine, "widthAnchor"), "constraintEqualToConstant:", 140));
        add(machine, line(row.host ?? "", 12));
        const status = line(row.status, 11, true);
        add(machine, status);
        const actions = stack();
        msgInt(actions, "setOrientation:", 0);
        msgInt(actions, "setAlignment:", 10);
        msgDouble(actions, "setSpacing:", 6);
        msg1(heading, "addArrangedSubview:", actions);
        activate(msgDouble(msg(actions, "widthAnchor"), "constraintEqualToConstant:", 108));
        activate(
          msg1Double(
            msg(description, "widthAnchor"),
            "constraintEqualToAnchor:constant:",
            msg(heading, "widthAnchor"),
            -268,
          ),
        );
        const action = (parent: Id, title: string, callback: () => void, accessible = title) => {
          const tag = this.nextRowTag++;
          const button = this.button(parent, title, tag);
          msg1(button, "setAccessibilityLabel:", nsString(accessible));
          this.rowActions.set(tag, callback);
          tags.push(tag);
          return button;
        };
        if (row.deviceKey) {
          const deviceKey = row.deviceKey;
          const toggle = action(
            description,
            `${row.expanded ? "▾" : "▸"} ${row.title}`,
            () => {
              if (this.expanded.has(deviceKey)) this.expanded.delete(deviceKey);
              else this.expanded.add(deviceKey);
            },
            `${row.title}, ${words.services}`,
          );
          msgInt(toggle, "setBordered:", 0);
          msgInt(toggle, "setAlignment:", 0);
        } else add(description, row.key === "empty" ? label(row.title, 13) : line(row.title, 14));
        add(description, line(row.detail.split("\n")[0] ?? "", 12, true));
        msg1(view, "setToolTip:", nsString(row.detail));
        if (row.url) {
          const url = row.url;
          const open = action(
            actions,
            words.openShort,
            () => this.openUrl(url),
            `${words.openService}: ${row.title}`,
          );
          tintTitle(open, DARK.accent);
          activate(msgDouble(msg(open, "widthAnchor"), "constraintEqualToConstant:", 72));
        }
        if (!row.url) spacer(actions);
        if (row.copy) {
          const accessible = `${words.copy}: ${row.copy}`;
          const copy = action(actions, "", () => this.copyValue(copy, row.copy, accessible), accessible);
          activate(msgDouble(msg(copy, "widthAnchor"), "constraintEqualToConstant:", 30));
          msgInt(copy, "setBordered:", 0);
          this.buttonIcon(copy, "doc.on.doc", accessible);
        }
        const divider = autorelease(msg(msg(cls("NSView"), "alloc"), "init"));
        msgInt(divider, "setWantsLayer:", 1);
        msg1(msg(divider, "layer"), "setBackgroundColor:", msg(nsColor(DARK.raised), "CGColor"));
        height(divider, 1);
        add(view, divider);
        stored = { view, signature: structureOf(row), tags, status };
        this.rowViews.set(row.key, stored);
        msg1(this.directory, "addArrangedSubview:", view);
        widthTo(view, this.directory);
        continue;
      }
      msg1(this.directory, "addArrangedSubview:", stored.view);
      widthTo(stored.view, this.directory);
    }
  }

  private copyValue(button: Id, text: string, description: string): void {
    const pasteboard = msg(cls("NSPasteboard"), "generalPasteboard");
    msg(pasteboard, "clearContents");
    msg2(pasteboard, "setString:forType:", nsString(text), nsString("public.utf8-plain-text"));
    this.buttonIcon(button, "checkmark", managementWords().copied);
    const tag = Number(msg(button, "tag"));
    const timer = setTimeout(() => {
      this.feedbackTimers.delete(timer);
      if (!this.destroyed && this.controls.get(tag) === button)
        withAutoreleasePool(() => this.buttonIcon(button, "doc.on.doc", description));
    }, 1800);
    this.feedbackTimers.add(timer);
  }

  private buttonIcon(button: Id, symbol: string, description: string): void {
    const image = msg2(
      cls("NSImage"),
      "imageWithSystemSymbolName:accessibilityDescription:",
      nsString(symbol),
      nsString(description),
    );
    msg1(button, "setImage:", image);
    msg1(button, "setToolTip:", nsString(description));
    msg1(button, "setAccessibilityLabel:", nsString(description));
  }

  open(): void {
    if (this.destroyed) return;
    withAutoreleasePool(() => {
      this.prepare();
      msgInt(sharedApplication(), "activateIgnoringOtherApps:", 1);
      msg1(this.window, "makeKeyAndOrderFront:", NIL);
    });
  }
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const timer of this.feedbackTimers) clearTimeout(timer);
    this.feedbackTimers.clear();
    withAutoreleasePool(() => {
      for (const row of this.rowViews.values()) msg(row.view, "release");
      this.rowViews.clear();
      msg(this.window, "close");
      msg(this.window, "release");
      msg(this.handler.instance, "release");
    });
  }
}
