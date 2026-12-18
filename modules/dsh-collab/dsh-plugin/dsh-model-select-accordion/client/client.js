window.__ModuleLoader__.load({
  id: "dsh-model-select-accordion",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    const react = require("react");
    const reactJsx = require("react/jsx-runtime");
    const jsx = reactJsx.jsx;
    const jsxs = reactJsx.jsxs;
    const Fragment = reactJsx.Fragment;

    function tryRequire(id) {
      try {
        return require(id);
      } catch (_err) {
        return null;
      }
    }

    const _primitives =
      tryRequire("@deepseek-ai/dsh-client-ui-primitives/client") ||
      tryRequire("@deepseek-ai/dsh-client-ui-primitives") ||
      {};
    const _reactDom = tryRequire("react-dom");

    function isReactComp(c) {
      return (
        typeof c === "function" ||
        (typeof c === "object" && c !== null && "$$typeof" in c)
      );
    }

    //#region Safe 0.3.0-rc.3 Icon & Primitive Wrappers (never crash SlotErrorBoundary)
    function SafeChevronDown(props) {
      if (isReactComp(_primitives.IconChevronDownOutlineRegular)) {
        return jsx(_primitives.IconChevronDownOutlineRegular, props);
      }
      const size = props?.size ?? 14;
      return jsx("svg", {
        width: size,
        height: size,
        viewBox: "0 0 16 16",
        fill: "none",
        className: props?.className,
        "aria-hidden": "true",
        children: jsx("path", {
          d: "M4 6.25L8 10.25L12 6.25",
          stroke: "currentColor",
          strokeWidth: "1.35",
          strokeLinecap: "round",
          strokeLinejoin: "round",
        }),
      });
    }

    function SafeCheck(props) {
      if (isReactComp(_primitives.IconCheckOutlineRegular)) {
        return jsx(_primitives.IconCheckOutlineRegular, props);
      }
      const size = props?.size ?? 14;
      return jsx("svg", {
        width: size,
        height: size,
        viewBox: "0 0 16 16",
        fill: "none",
        className: props?.className,
        "aria-hidden": "true",
        children: jsx("path", {
          d: "M3.5 8.5L6.5 11.5L12.5 4.75",
          stroke: "currentColor",
          strokeWidth: "1.5",
          strokeLinecap: "round",
          strokeLinejoin: "round",
        }),
      });
    }

    function SafeWarning(props) {
      if (isReactComp(_primitives.IconWarningOutlineRegular)) {
        return jsx(_primitives.IconWarningOutlineRegular, props);
      }
      const size = props?.size ?? 16;
      return jsxs("svg", {
        width: size,
        height: size,
        viewBox: "0 0 16 16",
        fill: "none",
        className: props?.className,
        "aria-hidden": "true",
        children: [
          jsx("circle", {
            cx: "8",
            cy: "8",
            r: "6.25",
            stroke: "currentColor",
            strokeWidth: "1.3",
          }),
          jsx("path", {
            d: "M8 4.75V8.5M8 11H8.01",
            stroke: "currentColor",
            strokeWidth: "1.4",
            strokeLinecap: "round",
          }),
        ],
      });
    }

    function SafeDataIcon(props) {
      if (isReactComp(_primitives.IconDataOutlineRegular)) {
        return jsx(_primitives.IconDataOutlineRegular, props);
      }
      const size = props?.size ?? 16;
      return jsxs("svg", {
        width: size,
        height: size,
        viewBox: "0 0 16 16",
        fill: "none",
        className: props?.className,
        "aria-hidden": "true",
        children: [
          jsx("ellipse", {
            cx: "8",
            cy: "4.25",
            rx: "5",
            ry: "2",
            stroke: "currentColor",
            strokeWidth: "1.25",
          }),
          jsx("path", {
            d: "M3 4.25V11.75C3 12.85 5.24 13.75 8 13.75C10.76 13.75 13 12.85 13 11.75V4.25",
            stroke: "currentColor",
            strokeWidth: "1.25",
          }),
        ],
      });
    }

    function SafeCloseFill(props) {
      if (isReactComp(_primitives.IconCloseFillRegular)) {
        return jsx(_primitives.IconCloseFillRegular, props);
      }
      const size = props?.size ?? 14;
      return jsxs("svg", {
        width: size,
        height: size,
        viewBox: "0 0 16 16",
        fill: "none",
        className: props?.className,
        "aria-hidden": "true",
        children: [
          jsx("circle", {
            cx: "8",
            cy: "8",
            r: "6",
            fill: "currentColor",
            fillOpacity: "0.22",
          }),
          jsx("path", {
            d: "M5.75 5.75L10.25 10.25M10.25 5.75L5.75 10.25",
            stroke: "currentColor",
            strokeWidth: "1.35",
            strokeLinecap: "round",
          }),
        ],
      });
    }

    function SafeSearchIcon(props) {
      if (isReactComp(_primitives.IconSearchOutlineRegular)) {
        return jsx(_primitives.IconSearchOutlineRegular, props);
      }
      const size = props?.size ?? 14;
      return jsxs("svg", {
        width: size,
        height: size,
        viewBox: "0 0 16 16",
        fill: "none",
        className: props?.className,
        "aria-hidden": "true",
        children: [
          jsx("circle", {
            cx: "7.25",
            cy: "7.25",
            r: "4.5",
            stroke: "currentColor",
            strokeWidth: "1.3",
          }),
          jsx("path", {
            d: "M10.6 10.6L13.25 13.25",
            stroke: "currentColor",
            strokeWidth: "1.3",
            strokeLinecap: "round",
          }),
        ],
      });
    }

    function SafeThinkIcon(props) {
      if (isReactComp(_primitives.IconThinkOutlineRegular)) {
        return jsx(_primitives.IconThinkOutlineRegular, props);
      }
      const size = props?.size ?? 13;
      return jsx("svg", {
        width: size,
        height: size,
        viewBox: "0 0 16 16",
        fill: "none",
        className: props?.className,
        "aria-hidden": "true",
        children: jsx("path", {
          d: "M8 2.25C5.38 2.25 3.25 4.28 3.25 6.8C3.25 8.42 4.12 9.84 5.45 10.62V12.25C5.45 12.8 5.9 13.25 6.45 13.25H9.55C10.1 13.25 10.55 12.8 10.55 12.25V10.62C11.88 9.84 12.75 8.42 12.75 6.8C12.75 4.28 10.62 2.25 8 2.25Z",
          stroke: "currentColor",
          strokeWidth: "1.25",
          strokeLinejoin: "round",
        }),
      });
    }

    const SafeMenuSurface = isReactComp(_primitives.MenuSurface)
      ? _primitives.MenuSurface
      : react.forwardRef(function FallbackMenuSurface(props, ref) {
          return jsx("div", { ...props, ref });
        });

    function SafeStateDot(props) {
      if (isReactComp(_primitives.StateDot)) {
        return jsx(_primitives.StateDot, props);
      }
      return jsx("span", {
        className: "dshmsa-spinner-fallback",
        "aria-hidden": "true",
      });
    }

    function SafeTag(props) {
      if (isReactComp(_primitives.Tag)) {
        return jsx(_primitives.Tag, props);
      }
      return jsx("span", {
        className: `dshmsa-tag-fallback${props?.className ? ` ${props.className}` : ""}`,
        children: props?.children,
      });
    }

    function FallbackToast(props) {
      const onDoneRef = (0, react.useRef)(props?.onDone);
      onDoneRef.current = props?.onDone;
      (0, react.useEffect)(() => {
        const timer = setTimeout(() => onDoneRef.current?.(), 3600);
        return () => clearTimeout(timer);
      }, []);
      return jsxs("div", {
        className: "dshmsa-toast-fallback",
        role: "status",
        children: [props?.icon, jsx("span", { children: props?.text })],
      });
    }

    const SafeToast = isReactComp(_primitives.Toast)
      ? _primitives.Toast
      : FallbackToast;

    function FallbackPortal(props) {
      if (_reactDom && typeof _reactDom.createPortal === "function" && typeof document !== "undefined") {
        return _reactDom.createPortal(props.children, document.body);
      }
      return jsx(Fragment, { children: props.children });
    }
    //#endregion

    //#region CSS
    const css = `
body {
  --dshmsa-surface-bg: var(--dsw-menu-surface-fill, #f8fafc);
  --dshmsa-border: var(--dsw-alias-border-l1, rgba(24, 39, 58, 0.14));
  --dshmsa-border-strong: var(--dsw-alias-border-l2, rgba(24, 39, 58, 0.22));
  --dshmsa-section-bg: rgba(15, 23, 42, 0.045);
  --dshmsa-section-hover: rgba(15, 23, 42, 0.075);
  --dshmsa-row-hover: var(--dsw-alias-interactive-bg-hover, rgba(15, 23, 42, 0.06));
  --dshmsa-row-selected: rgba(37, 99, 235, 0.10);
  --dshmsa-pill-bg: rgba(15, 23, 42, 0.05);
  --dshmsa-pill-active-bg: rgba(37, 99, 235, 0.14);
  --dshmsa-pill-active-border: rgba(37, 99, 235, 0.42);
  --dshmsa-pill-active-fg: var(--dsw-alias-state-business-primary, #2563eb);
  --dshmsa-shadow: var(--dsw-elevation-prominent, 0 18px 48px rgba(2, 10, 22, 0.22), 0 2px 10px rgba(2, 10, 22, 0.10));
}
html[data-theme="dark"] body,
body[data-ds-dark-theme],
body[data-theme="dark"] {
  --dshmsa-surface-bg: var(--dsw-menu-surface-fill, #13161d);
  --dshmsa-border: var(--dsw-alias-border-l1, rgba(255, 255, 255, 0.09));
  --dshmsa-border-strong: var(--dsw-alias-border-l2, rgba(255, 255, 255, 0.15));
  --dshmsa-section-bg: rgba(255, 255, 255, 0.045);
  --dshmsa-section-hover: rgba(255, 255, 255, 0.08);
  --dshmsa-row-hover: var(--dsw-alias-interactive-bg-hover, rgba(255, 255, 255, 0.065));
  --dshmsa-row-selected: rgba(77, 148, 255, 0.16);
  --dshmsa-pill-bg: rgba(255, 255, 255, 0.05);
  --dshmsa-pill-active-bg: rgba(77, 148, 255, 0.20);
  --dshmsa-pill-active-border: rgba(96, 165, 250, 0.48);
  --dshmsa-pill-active-fg: #7ab8ff;
  --dshmsa-shadow: var(--dsw-elevation-prominent, 0 20px 52px rgba(0, 0, 0, 0.54), 0 3px 12px rgba(0, 0, 0, 0.32));
}

.dshmsa-root {
  position: relative;
  min-width: 0;
}

.dshmsa-trigger {
  anchor-name: var(--dsh-model-anchor);
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  max-width: 360px;
  height: 28px;
  padding: 0 6px 0 8px;
  border: none;
  border-radius: var(--dsw-radius-sm, 8px);
  outline: none;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 20px;
  font-weight: 400;
  cursor: pointer;
  transition: background 150ms cubic-bezier(0.16, 1, 0.3, 1), color 150ms cubic-bezier(0.16, 1, 0.3, 1);
}
@media (hover: hover) {
  .dshmsa-trigger:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-label-primary);
  }
}
.dshmsa-trigger:focus-visible:not([data-selection-focus]) {
  box-shadow: 0 0 0 2px var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #3b82f6));
}
.dshmsa-trigger:disabled {
  color: var(--dsw-alias-label-dimmed);
  cursor: default;
}
.dshmsa-trigger-icon {
  display: var(--dsh-composer-model-icon-display, none);
  flex: 0 0 auto;
}
.dshmsa-trigger-label {
  display: var(--dsh-composer-model-text-display, block);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dshmsa-trigger-effort {
  display: var(--dsh-composer-model-text-display, block);
  flex-shrink: 1000;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsw-alias-label-caption);
  font-variant-numeric: tabular-nums;
}
.dshmsa-chevron {
  flex: 0 0 auto;
  color: var(--dsw-alias-label-caption);
  transition: transform 150ms cubic-bezier(0.16, 1, 0.3, 1);
}
.dshmsa-chevron-open {
  transform: rotate(180deg);
}

.dshmsa-menu {
  box-sizing: border-box;
  position: fixed;
  z-index: 1100;
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: min(368px, calc(100vw - 24px));
  min-width: min(296px, calc(100vw - 24px));
  max-width: min(420px, calc(100vw - 24px));
  max-height: min(460px, calc(100dvh - 88px));
  padding: 8px;
  margin: 0;
  overflow: hidden;
  border-radius: var(--dsw-radius-lg, 12px);
  border: 1px solid var(--dshmsa-border);
  background: var(--dshmsa-surface-bg);
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1);
  box-shadow: var(--dshmsa-shadow);
  color: var(--dsw-alias-label-primary);
  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
}

@supports (position-anchor: --dsh-anchor-probe) {
  .dshmsa-menu[data-anchor-fallback="css"] {
    position-anchor: var(--dsh-model-anchor);
    right: anchor(right);
    bottom: calc(anchor(top) + 8px);
  }
}

.dshmsa-search-row {
  position: relative;
  display: flex;
  align-items: center;
  flex-shrink: 0;
  height: 32px;
  padding: 0 8px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 1px solid var(--dshmsa-border);
  background: var(--dshmsa-section-bg);
  transition: border-color 150ms cubic-bezier(0.16, 1, 0.3, 1);
}
.dshmsa-search-row:focus-within {
  border-color: var(--dsw-alias-state-business-primary, #3b82f6);
}
.dshmsa-search-icon {
  flex: 0 0 auto;
  color: var(--dsw-alias-label-caption);
  margin-right: 6px;
  display: inline-flex;
}
.dshmsa-search-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12.5px;
  line-height: 18px;
}
.dshmsa-search-input::placeholder {
  color: var(--dsw-alias-label-caption);
}
.dshmsa-search-clear {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  margin-left: 4px;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
}
.dshmsa-search-clear:hover {
  background: var(--dshmsa-row-hover);
  color: var(--dsw-alias-label-primary);
}

.dshmsa-effort-bar {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 7px 8px;
  border-radius: var(--dsw-radius-md, 9px);
  border: 1px solid var(--dshmsa-border);
  background: var(--dshmsa-section-bg);
}
.dshmsa-effort-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}
.dshmsa-effort-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 16px;
  color: var(--dsw-alias-label-secondary);
  letter-spacing: -0.01em;
}
.dshmsa-effort-current {
  font-size: 11.5px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 55%;
}
.dshmsa-effort-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.dshmsa-effort-pill {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 25px;
  padding: 0 9px;
  border-radius: 7px;
  border: 1px solid transparent;
  background: var(--dshmsa-pill-bg);
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  line-height: 16px;
  cursor: pointer;
  outline: none;
  transition: background 140ms cubic-bezier(0.16, 1, 0.3, 1), border-color 140ms cubic-bezier(0.16, 1, 0.3, 1), color 140ms cubic-bezier(0.16, 1, 0.3, 1);
}
.dshmsa-effort-pill:hover:not(:disabled) {
  background: var(--dshmsa-row-hover);
  border-color: var(--dshmsa-border-strong);
  color: var(--dsw-alias-label-primary);
}
.dshmsa-effort-pill:focus-visible {
  border-color: var(--dsw-alias-state-business-primary, #3b82f6);
}
.dshmsa-effort-pill-active {
  background: var(--dshmsa-pill-active-bg);
  border-color: var(--dshmsa-pill-active-border);
  color: var(--dshmsa-pill-active-fg);
  font-weight: 600;
}
.dshmsa-effort-pill:disabled {
  opacity: 0.55;
  cursor: default;
}

.dshmsa-status,
.dshmsa-empty {
  padding: 10px 8px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12.5px;
  line-height: 18px;
  text-align: center;
}

.dshmsa-error,
.dshmsa-warning {
  flex-shrink: 0;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-alias-interactive-bg-hover-danger, rgba(239, 68, 68, 0.12));
  color: var(--dsw-alias-state-error-primary, #ef4444);
  font-size: 11.5px;
  line-height: 16px;
}
.dshmsa-warning {
  background: var(--dsw-alias-bg-module-platform, rgba(245, 158, 11, 0.10));
  color: var(--dsw-alias-state-warn-label, #d97706);
}
.dshmsa-retry {
  flex: 0 0 auto;
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.dshmsa-groups {
  min-height: 0;
  flex: 1 1 auto;
  overflow-x: hidden;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-right: 1px;
}
.dshmsa-group {
  flex-shrink: 0;
  border-radius: 9px;
}
.dshmsa-group-header {
  box-sizing: border-box;
  width: 100%;
  height: 34px;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 0 9px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: var(--dshmsa-section-bg);
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  line-height: 18px;
  letter-spacing: -0.01em;
  text-align: left;
  cursor: pointer;
  outline: none;
  transition: background 140ms cubic-bezier(0.16, 1, 0.3, 1), border-color 140ms cubic-bezier(0.16, 1, 0.3, 1);
}
.dshmsa-group-header:hover,
.dshmsa-group-header:focus-visible {
  background: var(--dshmsa-section-hover);
  border-color: var(--dshmsa-border);
  color: var(--dsw-alias-label-primary);
}
.dshmsa-group-chevron {
  flex: 0 0 auto;
  color: var(--dsw-alias-label-caption);
  transition: transform 140ms cubic-bezier(0.16, 1, 0.3, 1);
}
.dshmsa-group-chevron-open {
  transform: rotate(180deg);
}
.dshmsa-group-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dshmsa-group-active-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--dsw-alias-state-business-primary, #3b82f6);
}
.dshmsa-group-count {
  flex: 0 0 auto;
  font-size: 11px;
  font-weight: 500;
  line-height: 16px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--dshmsa-pill-bg);
  color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
}
.dshmsa-group-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 3px 0 2px 6px;
}

.dshmsa-option {
  box-sizing: border-box;
  width: 100%;
  min-height: 34px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px 5px 12px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  text-align: left;
  cursor: pointer;
  outline: none;
  transition: background 120ms cubic-bezier(0.16, 1, 0.3, 1), border-color 120ms cubic-bezier(0.16, 1, 0.3, 1);
}
.dshmsa-option:hover:not(:disabled),
.dshmsa-option:focus-visible,
.dshmsa-option-highlighted:not(:disabled) {
  background: var(--dshmsa-row-hover);
}
.dshmsa-option-selected {
  background: var(--dshmsa-row-selected);
  border-color: var(--dshmsa-border);
}
.dshmsa-option:disabled {
  color: var(--dsw-alias-label-dimmed);
  cursor: default;
}
.dshmsa-option-copy {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.dshmsa-model-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.dshmsa-model-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 450;
  line-height: 18px;
}
.dshmsa-option-selected .dshmsa-model-name {
  font-weight: 600;
}
.dshmsa-badged-name {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  min-width: 0;
  white-space: nowrap;
}
.dshmsa-badged-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dshmsa-badge {
  flex: 0 0 auto;
}
.dshmsa-free-badge {
  flex: 0 0 auto;
  padding: 0 7px;
  border-radius: 999px;
  background: var(--dsw-static-green-600, #16a34a);
  color: #ffffff;
  font-size: 10.5px;
  font-weight: 600;
  line-height: 16px;
  white-space: nowrap;
}
.dshmsa-think-hint {
  flex: 0 0 auto;
  padding: 0 5px;
  border-radius: 5px;
  background: var(--dshmsa-pill-bg);
  color: var(--dsw-alias-label-tertiary);
  font-size: 10.5px;
  line-height: 15px;
  white-space: nowrap;
}
.dshmsa-description {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
}
.dshmsa-check {
  flex: 0 0 16px;
  display: grid;
  place-items: center;
  color: var(--dsw-alias-state-business-primary, var(--dsw-alias-label-primary));
}

.dshmsa-spinner-fallback {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 999px;
  border: 1.5px solid currentColor;
  border-right-color: transparent;
  animation: dshmsa-spin 0.75s linear infinite;
}
@keyframes dshmsa-spin {
  to { transform: rotate(360deg); }
}
.dshmsa-tag-fallback {
  display: inline-flex;
  align-items: center;
  padding: 0 5px;
  border-radius: 5px;
  font-size: 10.5px;
  line-height: 15px;
  background: var(--dshmsa-pill-bg);
  color: var(--dsw-alias-label-secondary);
}
.dshmsa-toast-fallback {
  position: fixed;
  bottom: 84px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 1200;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px;
  border-radius: 999px;
  border: 1px solid var(--dshmsa-border-strong);
  background: var(--dshmsa-surface-bg);
  box-shadow: var(--dshmsa-shadow);
  font-size: 12.5px;
  color: var(--dsw-alias-label-primary);
}

/* Pure Wallpaper View Mode (data-dsh-pure-mode) */
body[data-dsh-pure-mode] #root,
body[data-dsh-pure-mode] #app,
body[data-dsh-pure-mode] > [data-dsh-pure-app-root="true"] {
  opacity: 0 !important;
  visibility: hidden !important;
  pointer-events: none !important;
}
.dsh-pure-nav {
  display: none;
}
body[data-dsh-pure-mode] > .dsh-pure-nav {
  position: fixed;
  z-index: 1000;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 999px;
  background: rgba(7, 19, 33, 0.28);
  box-shadow: 0 8px 30px rgba(0, 0, 0, 0.20);
  backdrop-filter: blur(10px);
  opacity: 0.42;
  transition: opacity 0.18s ease;
}
body[data-dsh-pure-mode] > .dsh-pure-nav:hover,
body[data-dsh-pure-mode] > .dsh-pure-nav:focus-within {
  opacity: 1;
}
.dsh-pure-nav button {
  height: 30px;
  padding: 0 13px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: rgba(255, 255, 255, 0.86);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.dsh-pure-nav button:hover,
.dsh-pure-nav button:focus-visible {
  background: rgba(255, 255, 255, 0.14);
  outline: none;
}
.dsh-pure-nav button[aria-selected="true"] {
  background: rgba(255, 255, 255, 0.20);
  color: #ffffff;
}
`;
    //#endregion

    //#region Locales
    const zh = {
      "provider.account": "DeepSeek 账号",
      "trigger.fallback": "选择模型",
      "trigger.loading": "正在加载模型…",
      "trigger.selectAria": "选择模型",
      "trigger.aria": "选择模型，当前 {model}",
      "trigger.ariaEffort": "选择模型，当前 {model}，思考程度 {effort}",
      "menu.aria": "模型与思考程度",
      "menu.effort": "思考程度",
      "menu.effortHint": "推理等级",
      "effort.providerDefault": "Default",
      "search.placeholder": "搜索模型…",
      "search.clear": "清除搜索",
      "search.empty": "没有匹配的模型。",
      "status.loading": "正在刷新模型列表…",
      "error.action": "模型操作失败：{message}",
      "error.sessionInUse": "当前会话已被占用，可能是其他正在运行的 DSH 实例导致的，请退出其他实例后重试。",
      "action.reload": "重新加载",
      "warning.groupLoad": "{name} 加载失败：{message}",
      "empty.models": "暂无可用模型。",
      "empty.efforts": "当前模型未提供推理等级。",
      "provider.empty": "该提供方暂无可用模型。",
      "free.badge": "免费",
      "think.capable": "可调思考",
      "pure.tab": "纯净",
      "pure.aria": "会话视图",
    };

    const en = {
      "provider.account": "DeepSeek Account",
      "trigger.fallback": "Select model",
      "trigger.loading": "Loading models…",
      "trigger.selectAria": "Select model",
      "trigger.aria": "Select model, current {model}",
      "trigger.ariaEffort": "Select model, current {model}, reasoning effort {effort}",
      "menu.aria": "Model and reasoning effort",
      "menu.effort": "Thinking Effort",
      "menu.effortHint": "Reasoning",
      "effort.providerDefault": "Default",
      "search.placeholder": "Search models…",
      "search.clear": "Clear search",
      "search.empty": "No matching models.",
      "status.loading": "Refreshing model list…",
      "error.action": "Model operation failed: {message}",
      "error.sessionInUse": "This session is already in use by another running DSH instance. Quit other instances and try again.",
      "action.reload": "Reload",
      "warning.groupLoad": "{name} failed to load: {message}",
      "empty.models": "No models available.",
      "empty.efforts": "This model provides no reasoning effort levels.",
      "provider.empty": "No models available from this provider.",
      "free.badge": "Free",
      "think.capable": "Reasoning",
      "pure.tab": "Pure",
      "pure.aria": "Conversation views",
    };
    //#endregion

    //#region Helpers: Provider Ordering, Search & Eligibility
    /** DSH 0.3.0-rc.3 session model selection eligibility: ordinary sessions & continuable subagents. */
    function modelSelectable(address) {
      return address == null || address.mode === "continuable";
    }

    function providerRank(id) {
      if (id === "deepseek-account") return 0;
      if (id === "deepseek-official") return 1;
      if (typeof id === "string" && /^workbuddy/i.test(id)) return 2;
      return 3;
    }

    function orderProviders(groups) {
      return [...groups].sort((a, b) => providerRank(a.id) - providerRank(b.id));
    }

    /** Score a model against a multi-token query (higher > 0 means match, 0 means no match). */
    function scoreModelMatch(model, providerName, rawQuery) {
      const q = rawQuery.trim().toLowerCase();
      if (!q) return 1;
      const tokens = q.split(/\s+/).filter(Boolean);
      const name = String(model.name || "").toLowerCase();
      const id = String(model.id || "").toLowerCase();
      const desc = String(model.description || "").toLowerCase();
      const prov = String(providerName || "").toLowerCase();
      const haystack = `${name} ${id} ${prov} ${desc}`;

      let total = 0;
      for (const tok of tokens) {
        if (name.startsWith(tok) || id.startsWith(tok)) {
          total += 100;
        } else if (name.includes(tok)) {
          total += 70;
        } else if (id.includes(tok)) {
          total += 55;
        } else if (prov.includes(tok)) {
          total += 35;
        } else if (desc.includes(tok)) {
          total += 20;
        } else {
          // Ordered subsequence fallback across model name + id
          const target = `${name} ${id}`;
          let ti = 0;
          for (let i = 0; i < target.length && ti < tok.length; i++) {
            if (target[i] === tok[ti]) ti++;
          }
          if (ti === tok.length) {
            total += 12;
          } else if (!haystack.includes(tok)) {
            return 0;
          }
        }
      }
      return total;
    }
    //#endregion

    //#region AccordionModelSelect Component
    function selectionIdentityKey(sel) {
      if (!sel) return "";
      return `${sel.provider ?? ""}/${sel.model ?? ""}#${sel.reasoningEffort ?? ""}`;
    }

    function AccordionModelSelect({
      sessionId,
      locked,
      available,
      directory,
      load,
      select,
      resolveText,
      t,
      loadFreeModels,
      useMobile,
      useDocumentPortal,
    }) {
      const state = (0, react.useSyncExternalStore)(
        (fn) => directory.subscribe(fn),
        () => directory.getSnapshot()
      );
      const mobile = typeof useMobile === "function" ? useMobile() : false;
      const Portal = typeof useDocumentPortal === "function" ? useDocumentPortal() : FallbackPortal;

      const [open, setOpen] = (0, react.useState)(false);
      const [expanded, setExpanded] = (0, react.useState)(null);
      const [query, setQuery] = (0, react.useState)("");
      const [highlightedKey, setHighlightedKey] = (0, react.useState)(null);
      const [selectionFocus, setSelectionFocus] = (0, react.useState)(false);
      const [menuBox, setMenuBox] = (0, react.useState)(null);
      const [toast, setToast] = (0, react.useState)(null);
      const [optimistic, setOptimistic] = (0, react.useState)(null);
      const toastSeq = (0, react.useRef)(0);
      const selectGenRef = (0, react.useRef)(0);
      const lastActionRef = (0, react.useRef)("load");

      const stateCurrentKey = selectionIdentityKey(state.current);
      (0, react.useEffect)(() => {
        if (!optimistic) return;
        if (optimistic.sessionId !== sessionId) {
          setOptimistic(null);
          return;
        }
        const optKey = selectionIdentityKey(optimistic.selection);
        if (stateCurrentKey === optKey || (stateCurrentKey !== "" && stateCurrentKey !== optimistic.baselineKey)) {
          setOptimistic(null);
        }
      }, [optimistic, sessionId, stateCurrentKey]);

      const effectiveCurrent =
        optimistic !== null && optimistic.sessionId === sessionId
          ? optimistic.selection
          : state.current;

      const rootRef = (0, react.useRef)(null);
      const triggerRef = (0, react.useRef)(null);
      const menuRef = (0, react.useRef)(null);
      const searchRef = (0, react.useRef)(null);
      const pointerInsideMenuRef = (0, react.useRef)(false);
      const id = (0, react.useId)();
      const anchorVar = `--dsh-model-${id.replace(/[^\w-]/g, "")}`;

      // Only query `/dsh-bai-free` when a `b-ai` provider group exists in state.groups
      const [freeModels, setFreeModels] = (0, react.useState)(null);
      const hasBaiProvider = (0, react.useMemo)(
        () => state.groups.some((g) => g.id === FREE_PROVIDER_ID),
        [state.groups]
      );
      (0, react.useEffect)(() => {
        if (!hasBaiProvider || typeof loadFreeModels !== "function") return;
        let alive = true;
        loadFreeModels()
          .then((ids) => {
            if (alive) setFreeModels(Array.isArray(ids) ? ids : []);
          })
          .catch(() => {
            if (alive) setFreeModels([]);
          });
        return () => {
          alive = false;
        };
      }, [hasBaiProvider, loadFreeModels]);

      const freeSet = (0, react.useMemo)(
        () => (freeModels === null ? null : new Set(freeModels)),
        [freeModels]
      );
      const isFree = (modelId) => freeSet !== null && freeSet.has(modelId);

      // Full catalog across all configured providers and effort levels
      const accountName = t("provider.account");
      const orderedGroups = (0, react.useMemo)(
        () =>
          orderProviders(state.groups).map((group) => ({
            ...group,
            displayName: group.id === "deepseek-account" ? accountName : group.name,
          })),
        [state.groups, accountName]
      );

      const allChoices = (0, react.useMemo)(
        () =>
          orderedGroups.flatMap((group) =>
            group.models.map((model) => ({
              group,
              model,
              key: `${group.id}/${model.id}`,
            }))
          ),
        [orderedGroups]
      );

      const currentChoice = (0, react.useMemo)(() => {
        if (effectiveCurrent === null) return void 0;
        return allChoices.find(
          (c) =>
            c.group.id === effectiveCurrent.provider &&
            c.model.id === effectiveCurrent.model
        );
      }, [allChoices, effectiveCurrent]);

      const reasoning = currentChoice?.model?.reasoning ?? void 0;
      const reasoningEfforts = Array.isArray(reasoning?.efforts) ? reasoning.efforts : [];
      const effectiveEffort = effectiveCurrent?.reasoningEffort ?? reasoning?.defaultEffort;
      const effortLabel =
        currentChoice === void 0
          ? state.retainedEffort
          : reasoning == null
            ? state.retainedEffort
            : effectiveEffort === void 0
              ? t("effort.providerDefault")
              : reasoningEfforts.find((lvl) => lvl.id === effectiveEffort)?.name ?? effectiveEffort;

      // Full effort options: include `Default` when `defaultEffort === undefined` + ALL `reasoning.efforts`
      const effortChoices = (0, react.useMemo)(() => {
        if (reasoning == null || !Array.isArray(reasoning.efforts)) return [];
        const items = [];
        if (reasoning.defaultEffort === void 0) {
          items.push({
            key: "effort:__default__",
            effort: void 0,
            label: t("effort.providerDefault"),
            description: void 0,
          });
        }
        for (const effort of reasoning.efforts) {
          items.push({
            key: `effort:${effort.id}`,
            effort: effort.id,
            label: effort.name || effort.id,
            description: effort.description,
          });
        }
        return items;
      }, [reasoning, t]);

      const trimmedQuery = query.trim();
      const isSearching = trimmedQuery.length > 0;

      const filteredGroups = (0, react.useMemo)(() => {
        if (!isSearching) {
          return orderedGroups.map((group) => {
            const models =
              group.id === FREE_PROVIDER_ID
                ? [...group.models].sort((a, b) => (isFree(b.id) ? 1 : 0) - (isFree(a.id) ? 1 : 0))
                : group.models;
            return { ...group, models };
          });
        }
        return orderedGroups
          .map((group) => {
            const scored = [];
            for (const model of group.models) {
              const score = scoreModelMatch(model, group.displayName, trimmedQuery);
              if (score > 0) scored.push({ model, score });
            }
            scored.sort((a, b) => b.score - a.score);
            return {
              ...group,
              models: scored.map((entry) => entry.model),
            };
          })
          .filter((group) => group.models.length > 0);
      }, [orderedGroups, isSearching, trimmedQuery, freeSet]);

      // Flat visible selectable models (across expanded groups) for keyboard ArrowUp/ArrowDown
      const visibleSelectableModels = (0, react.useMemo)(() => {
        const list = [];
        for (const group of filteredGroups) {
          const groupOpen = isSearching || expanded === group.id;
          if (!groupOpen) continue;
          for (const model of group.models) {
            list.push({
              key: `${group.id}/${model.id}`,
              group,
              model,
            });
          }
        }
        return list;
      }, [filteredGroups, isSearching, expanded]);

      const pending = state.pending ?? null;
      const busy = pending !== null || state.status === "selecting";

      const reload = (0, react.useCallback)(() => {
        lastActionRef.current = "load";
        load();
      }, [load]);

      (0, react.useEffect)(() => {
        if (available) {
          lastActionRef.current = "load";
          load();
        }
      }, [available, load]);

      // Synchronous fixed-position measurement above trigger button (with viewport clamping & flip safety)
      const updateMenuPosition = (0, react.useCallback)(() => {
        const btn = triggerRef.current;
        if (!btn || typeof window === "undefined") return;
        const rect = btn.getBoundingClientRect();
        const vw = window.innerWidth || document.documentElement.clientWidth || 1024;
        const vh = window.innerHeight || document.documentElement.clientHeight || 768;
        const margin = 12;
        const gap = 8;
        const desiredWidth = Math.min(368, vw - margin * 2);

        // Right-align to trigger right edge, clamped within [margin, vw - desiredWidth - margin]
        let right = vw - rect.right;
        if (right < margin) right = margin;
        if (vw - right - desiredWidth < margin) {
          right = Math.max(margin, vw - desiredWidth - margin);
        }

        const spaceAbove = rect.top - margin - gap;
        const spaceBelow = vh - rect.bottom - margin - gap;

        if (spaceAbove >= 200 || spaceAbove >= spaceBelow) {
          setMenuBox({
            placement: "above",
            right,
            bottom: Math.max(margin, vh - rect.top + gap),
            top: void 0,
            maxHeight: Math.min(460, Math.max(160, spaceAbove)),
          });
        } else {
          setMenuBox({
            placement: "below",
            right,
            top: Math.max(margin, rect.bottom + gap),
            bottom: void 0,
            maxHeight: Math.min(460, Math.max(160, spaceBelow)),
          });
        }
      }, []);

      (0, react.useLayoutEffect)(() => {
        if (!open) return;
        updateMenuPosition();
        const onViewportChange = () => updateMenuPosition();
        window.addEventListener("resize", onViewportChange);
        window.addEventListener("scroll", onViewportChange, true);
        let ro = null;
        if (typeof ResizeObserver !== "undefined" && triggerRef.current) {
          ro = new ResizeObserver(onViewportChange);
          ro.observe(triggerRef.current);
        }
        return () => {
          window.removeEventListener("resize", onViewportChange);
          window.removeEventListener("scroll", onViewportChange, true);
          ro?.disconnect();
        };
      }, [open, updateMenuPosition]);

      // Auto-focus search input on desktop when opening
      (0, react.useEffect)(() => {
        if (!open || mobile) return;
        const frame = requestAnimationFrame(() => {
          searchRef.current?.focus({ preventScroll: true });
        });
        return () => cancelAnimationFrame(frame);
      }, [open, mobile]);

      // Outside-click listener checking BOTH trigger rootRef AND portaled menuRef
      (0, react.useEffect)(() => {
        if (!open) return;
        const clearPointerGuard = () => {
          setTimeout(() => {
            pointerInsideMenuRef.current = false;
          }, 0);
        };
        const closeOutside = (event) => {
          const target = event.target;
          if (target instanceof Node) {
            if (rootRef.current?.contains(target)) return;
            if (menuRef.current?.contains(target)) return;
          }
          setOpen(false);
        };
        document.addEventListener("pointerdown", closeOutside);
        document.addEventListener("mousedown", closeOutside);
        document.addEventListener("pointerup", clearPointerGuard, true);
        document.addEventListener("mouseup", clearPointerGuard, true);
        return () => {
          document.removeEventListener("pointerdown", closeOutside);
          document.removeEventListener("mousedown", closeOutside);
          document.removeEventListener("pointerup", clearPointerGuard, true);
          document.removeEventListener("mouseup", clearPointerGuard, true);
          pointerInsideMenuRef.current = false;
        };
      }, [open]);

      if (!available) return null;

      const show = () => {
        setSelectionFocus(false);
        setQuery("");
        setHighlightedKey(null);
        if (effectiveCurrent !== null) {
          const activeGroup = orderedGroups.find((g) => g.id === effectiveCurrent.provider);
          setExpanded(activeGroup ? activeGroup.id : (orderedGroups[0]?.id ?? null));
        } else {
          setExpanded(orderedGroups[0]?.id ?? null);
        }
        setOpen(true);
        reload();
      };

      const close = (restoreFocus = false) => {
        pointerInsideMenuRef.current = false;
        setOpen(false);
        if (restoreFocus) {
          setSelectionFocus(true);
          queueMicrotask(() => {
            triggerRef.current?.focus({ preventScroll: true });
          });
        }
      };

      const settleSelection = (result, shouldClose) => {
        if (result === void 0) return;
        if (result && result.ok !== false) {
          if (shouldClose && rootRef.current !== null) {
            close(true);
          }
          return;
        }
        const err = result?.error;
        const snapshotError = directory.getSnapshot().error;
        const text =
          err?.code === "session/writer-held"
            ? t("error.sessionInUse")
            : t("error.action", {
                message: err
                  ? `${err.code}: ${err.message}`
                  : (snapshotError ?? "unknown error"),
              });
        toastSeq.current += 1;
        setToast({
          seq: toastSeq.current,
          text,
        });
      };

      const chooseModel = (group, model) => {
        const isAlreadySelected =
          effectiveCurrent?.provider === group.id && effectiveCurrent?.model === model.id;
        if (isAlreadySelected) {
          close(true);
          return;
        }
        const modelEfforts = Array.isArray(model.reasoning?.efforts)
          ? model.reasoning.efforts
          : [];
        const carriedEffort =
          effectiveEffort !== void 0 && modelEfforts.some((e) => e.id === effectiveEffort)
            ? effectiveEffort
            : model.reasoning?.defaultEffort;
        const selection = {
          provider: group.id,
          model: model.id,
          ...(carriedEffort === void 0 ? {} : { reasoningEffort: carriedEffort }),
        };
        const hasEditableEfforts =
          model.reasoning !== void 0 && modelEfforts.length > 0;
        const gen = ++selectGenRef.current;
        setOptimistic({
          sessionId,
          selection,
          baselineKey: stateCurrentKey,
        });
        lastActionRef.current = "select";
        // Keep dropdown open when switching to a model that exposes reasoning effort pills so user can immediately click an effort pill (or click outside / Esc / same row to close)
        void Promise.resolve(select(selection)).then((res) => {
          if (res && res.ok === false && selectGenRef.current === gen) {
            setOptimistic(null);
          }
          settleSelection(res, !hasEditableEfforts);
        });
      };

      const chooseEffort = (effort) => {
        if (effectiveCurrent === null) return;
        if (effectiveEffort === effort) {
          close(true);
          return;
        }
        const selection = {
          provider: effectiveCurrent.provider,
          model: effectiveCurrent.model,
          ...(effort === void 0 ? {} : { reasoningEffort: effort }),
        };
        const gen = ++selectGenRef.current;
        setOptimistic({
          sessionId,
          selection,
          baselineKey: stateCurrentKey,
        });
        lastActionRef.current = "select";
        void Promise.resolve(select(selection)).then((res) => {
          if (res && res.ok === false && selectGenRef.current === gen) {
            setOptimistic(null);
          }
          settleSelection(res, true);
        });
      };

      const renderBadgedModelName = (model, placement) => {
        if (!model.badge) return model.name;
        const badgeText =
          typeof resolveText === "function"
            ? resolveText(model.badge.text)
            : String(model.badge.text ?? "");
        return jsxs("span", {
          className: "dshmsa-badged-name",
          children: [
            placement === "trigger"
              ? jsx(SafeTag, {
                  className: "dshmsa-badge",
                  tone: model.badge.tone,
                  children: badgeText,
                })
              : null,
            jsx("span", {
              className: "dshmsa-badged-text",
              children: model.name,
            }),
            placement !== "trigger"
              ? jsx(SafeTag, {
                  className: "dshmsa-badge",
                  tone: model.badge.tone,
                  children: badgeText,
                })
              : null,
          ],
        });
      };

      const waiting = currentChoice === void 0 && state.status === "loading";
      const modelLabelText = waiting
        ? t("trigger.loading")
        : (currentChoice?.model?.name ?? state.current?.model ?? t("trigger.fallback"));
      const triggerTitle =
        effortLabel === void 0 ? modelLabelText : `${modelLabelText} · ${effortLabel}`;
      const triggerAria = waiting
        ? t("trigger.loading")
        : currentChoice === void 0 && effectiveCurrent === null
          ? t("trigger.selectAria")
          : effortLabel === void 0
            ? t("trigger.aria", { model: modelLabelText })
            : t("trigger.ariaEffort", { model: modelLabelText, effort: effortLabel });

      const onKeyDown = (event) => {
        if (event.nativeEvent?.isComposing) return;
        if (event.key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          if (query !== "") {
            setQuery("");
            setHighlightedKey(null);
            searchRef.current?.focus({ preventScroll: true });
          } else {
            close(true);
          }
          return;
        }
        if (!open) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          if (visibleSelectableModels.length === 0) return;
          event.preventDefault();
          const curIdx = visibleSelectableModels.findIndex((m) => m.key === highlightedKey);
          const fallbackIdx = visibleSelectableModels.findIndex(
            (m) =>
              m.group.id === effectiveCurrent?.provider &&
              m.model.id === effectiveCurrent?.model
          );
          const base = curIdx >= 0 ? curIdx : fallbackIdx >= 0 ? fallbackIdx : 0;
          const step = event.key === "ArrowDown" ? 1 : -1;
          const nextIdx =
            curIdx < 0 && fallbackIdx < 0 && step > 0
              ? 0
              : (base + step + visibleSelectableModels.length) % visibleSelectableModels.length;
          const nextItem = visibleSelectableModels[nextIdx];
          if (nextItem) {
            setHighlightedKey(nextItem.key);
            const node = menuRef.current?.querySelector(
              `[data-model-key=${JSON.stringify(nextItem.key)}]`
            );
            node?.scrollIntoView?.({ block: "nearest" });
          }
          return;
        }
        if (event.key === "Enter" && document.activeElement === searchRef.current) {
          if (visibleSelectableModels.length === 0 || busy) return;
          event.preventDefault();
          const target =
            visibleSelectableModels.find((m) => m.key === highlightedKey) ??
            visibleSelectableModels[0];
          if (target) chooseModel(target.group, target.model);
        }
      };

      const onRootBlur = (event) => {
        if (pointerInsideMenuRef.current) return;
        const related = event.relatedTarget;
        if (related instanceof Node) {
          if (rootRef.current?.contains(related)) return;
          if (menuRef.current?.contains(related)) return;
        }
        // If focus is still inside menuRef (e.g. searchRef), keep open
        if (
          typeof document !== "undefined" &&
          document.activeElement instanceof Node &&
          (menuRef.current?.contains(document.activeElement) ||
            rootRef.current?.contains(document.activeElement))
        ) {
          return;
        }
        close(false);
      };

      const anchorStyle = { "--dsh-model-anchor": anchorVar };
      const menuInlineStyle =
        menuBox === null
          ? anchorStyle
          : {
              ...anchorStyle,
              right: `${menuBox.right}px`,
              left: "auto",
              ...(menuBox.bottom !== void 0
                ? { bottom: `${menuBox.bottom}px`, top: "auto" }
                : { top: `${menuBox.top}px`, bottom: "auto" }),
              maxHeight: `${menuBox.maxHeight}px`,
            };

      return jsxs("div", {
        ref: rootRef,
        className: "dshmsa-root",
        onKeyDown,
        onBlur: onRootBlur,
        children: [
          jsxs("button", {
            ref: triggerRef,
            type: "button",
            className: "dshmsa-trigger",
            style: anchorStyle,
            "aria-label": triggerAria,
            "aria-haspopup": "menu",
            "aria-expanded": open,
            "aria-controls": open ? `${id}-menu` : void 0,
            "aria-busy": busy,
            "data-selection-focus": selectionFocus ? "" : void 0,
            title: triggerTitle,
            disabled: locked,
            onBlur: () => setSelectionFocus(false),
            onClick: () => {
              if (open) close(true);
              else show();
            },
            children: [
              jsx(SafeDataIcon, {
                className: "dshmsa-trigger-icon",
                size: 16,
              }),
              jsx("span", {
                className: "dshmsa-trigger-label",
                children:
                  currentChoice === void 0
                    ? modelLabelText
                    : renderBadgedModelName(currentChoice.model, "trigger"),
              }),
              effortLabel !== void 0 &&
                jsx("span", {
                  className: "dshmsa-trigger-effort",
                  children: `· ${effortLabel}`,
                }),
              busy
                ? jsx(SafeStateDot, { state: "ongoing" })
                : jsx(SafeChevronDown, {
                    size: 14,
                    className: `dshmsa-chevron${open ? " dshmsa-chevron-open" : ""}`,
                  }),
            ],
          }),

          open &&
            jsx(Portal, {
              children: jsxs(SafeMenuSurface, {
                ref: menuRef,
                id: `${id}-menu`,
                "data-model-menu": "",
                "data-anchor-fallback": menuBox === null ? "css" : "measured",
                className: "dshmsa-menu",
                style: menuInlineStyle,
                role: "dialog",
                "aria-label": t("menu.aria"),
                "aria-busy": state.status === "loading" || busy,
                onKeyDown,
                onPointerDown: () => {
                  pointerInsideMenuRef.current = true;
                },
                onMouseDown: (event) => {
                  pointerInsideMenuRef.current = true;
                  const target = event.target;
                  // Keep native focus/selection on the search input, but prevent focus-loss blur when clicking accordion headers, effort pills, or scrollbar/padding
                  if (
                    target instanceof Element &&
                    target.closest("input, textarea, select, [contenteditable]") !== null
                  ) {
                    return;
                  }
                  event.preventDefault();
                },
                children: [
                  // 1. Compact Search Bar (auto-expands matching provider sections when typing)
                  jsxs("div", {
                    className: "dshmsa-search-row",
                    children: [
                      jsx("span", {
                        className: "dshmsa-search-icon",
                        children: jsx(SafeSearchIcon, { size: 13 }),
                      }),
                      jsx("input", {
                        ref: searchRef,
                        type: "text",
                        role: "searchbox",
                        className: "dshmsa-search-input",
                        "aria-label": t("search.placeholder"),
                        placeholder: t("search.placeholder"),
                        value: query,
                        readOnly: busy,
                        onChange: (e) => {
                          setQuery(e.target.value);
                          setHighlightedKey(null);
                        },
                      }),
                      query !== "" &&
                        jsx("button", {
                          type: "button",
                          className: "dshmsa-search-clear",
                          "aria-label": t("search.clear"),
                          disabled: busy,
                          onClick: () => {
                            setQuery("");
                            setHighlightedKey(null);
                            searchRef.current?.focus({ preventScroll: true });
                          },
                          children: jsx(SafeCloseFill, { size: 14 }),
                        }),
                    ],
                  }),

                  // 2. Pinned Inline `思考程度 / 推理等级` Pill Bar (always visible whenever currentChoice?.model?.reasoning exists)
                  reasoning != null &&
                    jsxs("div", {
                      className: "dshmsa-effort-bar",
                      role: "radiogroup",
                      "aria-label": t("menu.effort"),
                      children: [
                        jsxs("div", {
                          className: "dshmsa-effort-head",
                          children: [
                            jsxs("span", {
                              className: "dshmsa-effort-title",
                              children: [
                                jsx(SafeThinkIcon, { size: 13 }),
                                jsx("span", {
                                  children: `${t("menu.effort")} · ${t("menu.effortHint")}`,
                                }),
                              ],
                            }),
                            jsx("span", {
                              className: "dshmsa-effort-current",
                              title: currentChoice?.model?.name,
                              children: `${currentChoice?.model?.name ?? ""}${effortLabel ? ` · ${effortLabel}` : ""}`,
                            }),
                          ],
                        }),
                        effortChoices.length === 0
                          ? jsx("div", {
                              className: "dshmsa-empty",
                              children: t("empty.efforts"),
                            })
                          : jsx("div", {
                              className: "dshmsa-effort-pills",
                              children: effortChoices.map((level) => {
                                const isActiveEffort = effectiveEffort === level.effort;
                                const isPendingEffort =
                                  pending !== null &&
                                  pending.provider === effectiveCurrent?.provider &&
                                  pending.model === effectiveCurrent?.model &&
                                  pending.reasoningEffort === level.effort;
                                return jsxs(
                                  "button",
                                  {
                                    type: "button",
                                    role: "menuitemradio",
                                    "aria-checked": isActiveEffort,
                                    className: `dshmsa-effort-pill${isActiveEffort ? " dshmsa-effort-pill-active" : ""}`,
                                    title: level.description || level.label,
                                    disabled: busy,
                                    onClick: () => chooseEffort(level.effort),
                                    children: [
                                      jsx("span", { children: level.label }),
                                      isPendingEffort
                                        ? jsx(SafeStateDot, { state: "ongoing" })
                                        : isActiveEffort
                                          ? jsx(SafeCheck, { size: 12 })
                                          : null,
                                    ],
                                  },
                                  level.key
                                );
                              }),
                            }),
                      ],
                    }),

                  // 3. Loading / Error / Provider Failure Notices
                  state.status === "loading" &&
                    allChoices.length === 0 &&
                    jsx("div", {
                      className: "dshmsa-status",
                      children: t("status.loading"),
                    }),

                  state.error !== null &&
                    lastActionRef.current === "load" &&
                    jsxs("div", {
                      className: "dshmsa-error",
                      children: [
                        jsx("span", {
                          children: t("error.action", { message: state.error }),
                        }),
                        jsx("button", {
                          type: "button",
                          className: "dshmsa-retry",
                          onClick: reload,
                          children: t("action.reload"),
                        }),
                      ],
                    }),

                  state.failures.map((failure) =>
                    jsxs(
                      "div",
                      {
                        className: "dshmsa-warning",
                        children: [
                          jsx("span", {
                            children: t("warning.groupLoad", {
                              name:
                                failure.id === "deepseek-account"
                                  ? accountName
                                  : failure.name,
                              message: failure.message,
                            }),
                          }),
                          jsx("button", {
                            type: "button",
                            className: "dshmsa-retry",
                            onClick: reload,
                            children: t("action.reload"),
                          }),
                        ],
                      },
                      failure.id
                    )
                  ),

                  // 4. Per-Provider Collapsible Accordion Sections
                  filteredGroups.length > 0 &&
                    jsx("div", {
                      className: "dshmsa-groups scrollable",
                      role: "menu",
                      "aria-label": t("menu.aria"),
                      children: filteredGroups.map((group) => {
                        const isExpanded = isSearching || expanded === group.id;
                        const groupHasCurrent =
                          effectiveCurrent !== null && effectiveCurrent.provider === group.id;
                        const groupIsFreeProvider = group.id === FREE_PROVIDER_ID;

                        return jsxs(
                          "section",
                          {
                            role: "group",
                            "aria-label": group.displayName,
                            className: "dshmsa-group",
                            children: [
                              jsxs("button", {
                                type: "button",
                                className: "dshmsa-group-header",
                                "aria-expanded": isExpanded,
                                onClick: () => {
                                  if (isSearching) return;
                                  setExpanded(isExpanded ? null : group.id);
                                },
                                children: [
                                  jsx(SafeChevronDown, {
                                    size: 13,
                                    className: `dshmsa-group-chevron${isExpanded ? " dshmsa-group-chevron-open" : ""}`,
                                  }),
                                  jsx("span", {
                                    className: "dshmsa-group-title",
                                    children: group.displayName,
                                  }),
                                  groupHasCurrent &&
                                    jsx("span", {
                                      className: "dshmsa-group-active-dot",
                                      "aria-hidden": "true",
                                    }),
                                  jsx("span", {
                                    className: "dshmsa-group-count",
                                    children: String(group.models.length),
                                  }),
                                ],
                              }),
                              isExpanded &&
                                jsx("div", {
                                  className: "dshmsa-group-body",
                                  children:
                                    group.models.length === 0
                                      ? jsx("div", {
                                          className: "dshmsa-empty",
                                          children: t("provider.empty"),
                                        })
                                      : group.models.map((model) => {
                                          const rowKey = `${group.id}/${model.id}`;
                                          const selected =
                                            effectiveCurrent?.provider === group.id &&
                                            effectiveCurrent?.model === model.id;
                                          const isPendingModel =
                                            pending?.provider === group.id &&
                                            pending?.model === model.id;
                                          const isHighlighted = highlightedKey === rowKey;
                                          const hasModelReasoning =
                                            model.reasoning !== void 0 &&
                                            Array.isArray(model.reasoning.efforts) &&
                                            model.reasoning.efforts.length > 0;

                                          return jsxs(
                                            "button",
                                            {
                                              type: "button",
                                              role: "menuitemradio",
                                              "aria-checked": selected,
                                              "data-model-key": rowKey,
                                              className: `dshmsa-option${selected ? " dshmsa-option-selected" : ""}${isHighlighted ? " dshmsa-option-highlighted" : ""}`,
                                              title: model.description
                                                ? `${model.name} — ${model.description}`
                                                : model.name,
                                              disabled: busy,
                                              onMouseEnter: () => setHighlightedKey(rowKey),
                                              onClick: () => chooseModel(group, model),
                                              children: [
                                                jsxs("span", {
                                                  className: "dshmsa-option-copy",
                                                  children: [
                                                    jsxs("span", {
                                                      className: "dshmsa-model-row",
                                                      children: [
                                                        jsx("span", {
                                                          className: "dshmsa-model-name",
                                                          children: renderBadgedModelName(
                                                            model,
                                                            "option"
                                                          ),
                                                        }),
                                                        groupIsFreeProvider &&
                                                          isFree(model.id) &&
                                                          jsx("span", {
                                                            className: "dshmsa-free-badge",
                                                            children: t("free.badge"),
                                                          }),
                                                        hasModelReasoning &&
                                                          jsx("span", {
                                                            className: "dshmsa-think-hint",
                                                            children: selected && effortLabel
                                                              ? effortLabel
                                                              : t("think.capable"),
                                                          }),
                                                      ],
                                                    }),
                                                    model.description !== void 0 &&
                                                      model.description !== "" &&
                                                      jsx("span", {
                                                        className: "dshmsa-description",
                                                        children: model.description,
                                                      }),
                                                  ],
                                                }),
                                                jsx("span", {
                                                  className: "dshmsa-check",
                                                  children: isPendingModel
                                                    ? jsx(SafeStateDot, { state: "ongoing" })
                                                    : selected
                                                      ? jsx(SafeCheck, { size: 14 })
                                                      : null,
                                                }),
                                              ],
                                            },
                                            model.id
                                          );
                                        }),
                                }),
                            ],
                          },
                          group.id
                        );
                      }),
                    }),

                  state.status === "ready" &&
                    filteredGroups.length === 0 &&
                    jsx("div", {
                      className: "dshmsa-empty",
                      role: "status",
                      children: t(allChoices.length === 0 ? "empty.models" : "search.empty"),
                    }),
                ],
              }),
            }),

          toast !== null &&
            jsx(
              SafeToast,
              {
                text: toast.text,
                icon: jsx(SafeWarning, { size: 16 }),
                anchor: rootRef.current?.closest("[data-composer-card]") ?? null,
                onDone: () => setToast(null),
              },
              toast.seq
            ),
        ],
      });
    }
    //#endregion

    //#region Client Entry & Pure Wallpaper View Tab
    /** Dictionary namespace owned by this plugin. */
    const NS = "model-select-accordion";
    /** Loopback RPC channel returning the current free B.AI model ids. */
    const FREE_CHANNEL = "/dsh-bai-free";
    /** DSH provider id whose models the "免费" badge applies to. */
    const FREE_PROVIDER_ID = "b-ai";

    const inject = [
      "locale",
      "sessions",
      "slots",
      "remote",
      "remote.session",
      "connection",
      "uiResponsive",
    ];

    function apply(ctx) {
      ctx.effect(
        () => ctx.locale.register(NS, { zh, en }),
        "model-select-accordion: dictionaries"
      );

      // Inject plugin stylesheet with clean unload disposal
      ctx.effect(() => {
        if (typeof document === "undefined") return () => {};
        const tagId = "dsh-model-select-accordion/v2.css";
        let tag = document.querySelector(
          "style[data-plugin-css=" + JSON.stringify(tagId) + "]"
        );
        const created = tag === null;
        if (tag === null) {
          tag = document.createElement("style");
          tag.dataset.plugin = "dsh-model-select-accordion";
          tag.dataset.pluginCss = tagId;
          tag.textContent = css;
          document.head.appendChild(tag);
        }
        return () => {
          if (created) tag?.remove();
        };
      }, "model-select-accordion: styles");

      // Pure Anime Wallpaper View Tab ("纯净" / `data-dsh-pure-mode`) next to "对话" / "轨迹"
      ctx.effect(() => {
        if (typeof document === "undefined") return () => {};
        const pureAttribute = "data-dsh-pure-mode";
        const pureStyle = document.createElement("style");
        pureStyle.dataset.plugin = "dsh-pure-wallpaper-view";
        pureStyle.textContent = `
body[data-dsh-pure-mode] > [data-dsh-skin-layer]:not([data-dsh-skin-layer="background"]) { display: none !important; }
body[data-dsh-pure-mode] > [data-dsh-skin-layer="background"] > :not(img):not(video):not(canvas) { display: none !important; }
body[data-dsh-pure-mode] > [aria-hidden="true"][style*="backdrop-filter"] { display: none !important; }
`;
        document.head.appendChild(pureStyle);

        const overlay = document.createElement("nav");
        overlay.className = "dsh-pure-nav";
        overlay.setAttribute("aria-label", "会话视图");

        const exitPureMode = (targetLabel) => {
          document.body.removeAttribute(pureAttribute);
          for (const marked of document.querySelectorAll('[data-dsh-pure-app-root="true"]')) {
            marked.removeAttribute("data-dsh-pure-app-root");
          }
          if (!targetLabel) return;
          queueMicrotask(() => {
            const candidates = [
              ...document.querySelectorAll('[data-conversation-tabs] [role="tab"]'),
              ...document.querySelectorAll('[role="tab"]'),
            ];
            const tab = candidates.find(
              (node) =>
                !overlay.contains(node) &&
                node.dataset.dshPureTab !== "true" &&
                node.textContent?.trim() === targetLabel
            );
            tab?.click();
          });
        };

        const rebuildOverlayButtons = (siblingLabels) => {
          const labels =
            Array.isArray(siblingLabels) && siblingLabels.length > 0
              ? [...siblingLabels, "纯净"]
              : ["对话", "轨迹", "纯净"];
          overlay.replaceChildren();
          for (const label of labels) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.textContent = label;
            btn.setAttribute("role", "tab");
            btn.setAttribute("aria-selected", label === "纯净" ? "true" : "false");
            btn.addEventListener("click", () => {
              if (label !== "纯净") exitPureMode(label);
            });
            overlay.appendChild(btn);
          }
        };
        rebuildOverlayButtons(["对话", "轨迹"]);
        document.body.appendChild(overlay);

        const enterPureMode = (sourceButton) => {
          const appRoot = sourceButton?.closest?.("body > *");
          if (appRoot && appRoot !== overlay) {
            appRoot.setAttribute("data-dsh-pure-app-root", "true");
          }
          const parentTablist = sourceButton?.closest?.('[role="tablist"]');
          if (parentTablist) {
            const realLabels = [...parentTablist.querySelectorAll(':scope > [role="tab"]')]
              .filter((node) => node.dataset.dshPureTab !== "true")
              .map((node) => node.textContent?.trim())
              .filter(Boolean);
            if (realLabels.length > 0) rebuildOverlayButtons(realLabels);
          }
          document.body.setAttribute(pureAttribute, "");
        };

        const onPureKeyDown = (event) => {
          if (event.key === "Escape" && document.body.hasAttribute(pureAttribute)) {
            event.preventDefault();
            exitPureMode(null);
          }
        };
        document.addEventListener("keydown", onPureKeyDown);

        const isConversationViewTablist = (tablist, tabs) => {
          if (tablist.hasAttribute("data-conversation-tabs")) return tabs.length >= 1;
          const texts = tabs.map((tab) => tab.textContent?.trim());
          const hasChat = texts.includes("对话") || texts.includes("Chat");
          const hasTraj = texts.includes("轨迹") || texts.includes("Trajectory");
          return hasChat && hasTraj;
        };

        const attachPureTab = () => {
          for (const tablist of document.querySelectorAll('[role="tablist"]')) {
            const tabs = [...tablist.querySelectorAll(':scope > [role="tab"]')];
            if (tabs.some((tab) => tab.dataset.dshPureTab === "true")) continue;
            if (!isConversationViewTablist(tablist, tabs)) continue;

            // Pick an inactive tab so we copy only base `.tab` class without `.tabActive`
            const template =
              tabs.find((tab) => tab.getAttribute("aria-selected") === "false") ??
              tabs.find((tab) => tab.textContent?.trim() === "轨迹") ??
              tabs[0];
            if (!template) continue;

            const button = document.createElement("button");
            button.type = "button";
            button.setAttribute("role", "tab");
            button.className = (template.className || "")
              .split(/\s+/)
              .filter((cls) => cls && !/tabActive/i.test(cls))
              .join(" ");
            button.dataset.dshPureTab = "true";
            button.setAttribute("aria-selected", "false");

            const templateSpan = template.querySelector("span");
            if (templateSpan) {
              const span = document.createElement("span");
              span.className = templateSpan.className;
              span.textContent = "纯净";
              button.appendChild(span);
            } else {
              button.textContent = "纯净";
            }

            button.addEventListener("click", () => enterPureMode(button));
            tablist.appendChild(button);
          }
        };

        attachPureTab();
        let rafPending = false;
        const scheduleAttachPureTab = () => {
          if (rafPending) return;
          rafPending = true;
          requestAnimationFrame(() => {
            rafPending = false;
            attachPureTab();
          });
        };
        const observer = new MutationObserver(scheduleAttachPureTab);
        if (document.body) {
          observer.observe(document.body, { childList: true, subtree: true });
        }

        return () => {
          observer.disconnect();
          document.removeEventListener("keydown", onPureKeyDown);
          document.body.removeAttribute(pureAttribute);
          for (const marked of document.querySelectorAll('[data-dsh-pure-app-root="true"]')) {
            marked.removeAttribute("data-dsh-pure-app-root");
          }
          pureStyle.remove();
          overlay.remove();
          for (const tab of document.querySelectorAll('[data-dsh-pure-tab="true"]')) {
            tab.remove();
          }
        };
      }, "model-select-accordion: pure wallpaper view");

      // Shadow `conversation.input.model` at priority -100 WITHOUT re-declaring `children`
      ctx.inject(["slots", "modelDirectories", "sessions"], (scope) => {
        const models = scope.modelDirectories;
        const sessions = scope.sessions;
        scope.slots.inject("conversation.input.model", () =>
          scope.slots.register(
            {
              name: "conversation.input.model",
              priority: -100,
              locale: NS,
              inject: (sessionId) => {
                const directory = models.directoryFor(sessionId);
                const available = modelSelectable(sessions.subagentAddress(sessionId));
                return {
                  available,
                  directory: directory.store,
                  load: () => {
                    if (available) directory.load().catch(() => {});
                  },
                  resolveText: (text) => ctx.locale.resolveText(text),
                  loadFreeModels: () =>
                    ctx.connection.rpc
                      .call(FREE_CHANNEL, "free", null)
                      .then((result) =>
                        result &&
                        result.ok === true &&
                        result.value &&
                        Array.isArray(result.value.free)
                          ? result.value.free
                          : []
                      )
                      .catch(() => []),
                  select: (selection) =>
                    available ? directory.select(selection) : Promise.resolve(void 0),
                };
              },
            },
            AccordionModelSelect
          )
        );
      });
    }
    //#endregion

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});
