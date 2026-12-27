// Windows-only native helpers for Cheese's custom title bar.
//
// Electrobun's `hiddenInset` window keeps the native resize frame and enables
// WebView2 non-client hit testing for draggable regions, but WebView2's child
// HWND covers the custom title bar:
//   * Its maximize button never answers HTMAXBUTTON, so Windows 11 does not
//     show Snap Layouts when hovering it.
//   * The top resize border is folded into the client area, so the top edge
//     cannot be dragged to resize.
//
// This DLL installs two tiny transparent child windows over those regions and
// subclasses the top-level window to keep them aligned. It runs its window
// work on Electrobun's UI thread through libNativeWrapper's exported
// uiRunOnMainThread dispatcher.

#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#define _WIN32_WINNT 0x0A00

#include <windows.h>
#include <windowsx.h>
#include <commctrl.h>

#include <algorithm>
#include <cmath>
#include <cstdint>

namespace {

constexpr const wchar_t* kMaxOverlayClass = L"CheeseMaxButtonOverlay";
constexpr const wchar_t* kTopResizeClass = L"CheeseTopResizeBorder";
constexpr UINT_PTR kParentSubclassId = 0x43484545;

using UiRunOnMainThreadFn = void (*)(void (*)(void*), void*);
using OverlayNotifyFn = void (*)(uint32_t);

HMODULE g_module = nullptr;
UiRunOnMainThreadFn g_runOnMainThread = nullptr;

struct OverlayState {
  HWND parent = nullptr;
  HWND maxOverlay = nullptr;
  HWND topResize = nullptr;
  OverlayNotifyFn notify = nullptr;

  bool hasRect = false;
  double cssTop = 0.0;
  double cssRight = 0.0;
  double cssWidth = 0.0;
  double cssHeight = 0.0;
  double pageZoom = 1.0;
  double minWidthCss = 0.0;
  double minHeightCss = 0.0;

  bool hovered = false;
  bool pressed = false;
  uint32_t lastNotified = 0;

  bool maxVisible = false;
  int maxX = 0;
  int maxY = 0;
  int maxW = 0;
  int maxH = 0;
  bool topVisible = false;
  int topW = 0;
  int topH = 0;
};

OverlayState* g_state = nullptr;

LRESULT CALLBACK maxOverlayProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam);
LRESULT CALLBACK topResizeProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam);
LRESULT CALLBACK parentSubclassProc(
    HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam, UINT_PTR id, DWORD_PTR refData);

bool loadUiDispatcher() {
  if (g_runOnMainThread) return true;
  HMODULE wrapper = GetModuleHandleW(L"libNativeWrapper.dll");
  if (!wrapper) return false;
  g_runOnMainThread = reinterpret_cast<UiRunOnMainThreadFn>(
      GetProcAddress(wrapper, "uiRunOnMainThread"));
  return g_runOnMainThread != nullptr;
}

bool runOnUiThread(void (*callback)(void*), void* context) {
  if (!loadUiDispatcher()) return false;
  g_runOnMainThread(callback, context);
  return true;
}

bool registerOverlayClasses() {
  if (!g_module) {
    GetModuleHandleExW(
        GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS |
            GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
        reinterpret_cast<LPCWSTR>(&registerOverlayClasses), &g_module);
  }

  WNDCLASSEXW maxClass{};
  maxClass.cbSize = sizeof(maxClass);
  maxClass.lpfnWndProc = maxOverlayProc;
  maxClass.hInstance = g_module;
  maxClass.hCursor = LoadCursorW(nullptr, IDC_ARROW);
  maxClass.hbrBackground = static_cast<HBRUSH>(GetStockObject(NULL_BRUSH));
  maxClass.lpszClassName = kMaxOverlayClass;
  if (!RegisterClassExW(&maxClass) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) {
    return false;
  }

  WNDCLASSEXW topClass{};
  topClass.cbSize = sizeof(topClass);
  topClass.lpfnWndProc = topResizeProc;
  topClass.hInstance = g_module;
  topClass.hCursor = LoadCursorW(nullptr, IDC_ARROW);
  topClass.hbrBackground = static_cast<HBRUSH>(GetStockObject(NULL_BRUSH));
  topClass.lpszClassName = kTopResizeClass;
  if (!RegisterClassExW(&topClass) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) {
    return false;
  }
  return true;
}

OverlayState* stateFromWindow(HWND hwnd) {
  auto* state = reinterpret_cast<OverlayState*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
  if (!state || !g_state || state != g_state) return nullptr;
  if (!state->parent || !IsWindow(state->parent)) return nullptr;
  return state;
}

void notifyOverlayState(OverlayState* state) {
  if (!state || !state->notify) return;
  const uint32_t code = (state->hovered ? 1u : 0u) | (state->pressed ? 2u : 0u);
  if (code == state->lastNotified) return;
  state->lastNotified = code;
  state->notify(code);
}

void setHovered(OverlayState* state, bool hovered) {
  if (!state || state->hovered == hovered) return;
  state->hovered = hovered;
  if (!hovered) state->pressed = false;
  notifyOverlayState(state);
}

void setPressed(OverlayState* state, bool pressed) {
  if (!state || state->pressed == pressed) return;
  state->pressed = pressed;
  if (pressed) state->hovered = true;
  notifyOverlayState(state);
}

void trackOverlayLeave(HWND hwnd, bool nonClient) {
  TRACKMOUSEEVENT track{};
  track.cbSize = sizeof(track);
  track.dwFlags = nonClient ? (TME_LEAVE | TME_NONCLIENT) : TME_LEAVE;
  track.hwndTrack = hwnd;
  track.dwHoverTime = 0;
  TrackMouseEvent(&track);
}

bool cursorInsideWindow(HWND hwnd) {
  POINT point{};
  if (!GetCursorPos(&point)) return false;
  RECT rect{};
  if (!GetWindowRect(hwnd, &rect)) return false;
  return PtInRect(&rect, point) != FALSE;
}

void setChildVisible(HWND child, bool visible) {
  if (!child) return;
  const bool currentlyVisible = IsWindowVisible(child) != FALSE;
  if (visible) {
    if (!currentlyVisible) ShowWindow(child, SW_SHOWNOACTIVATE);
  } else if (currentlyVisible) {
    ShowWindow(child, SW_HIDE);
  }
}

void layoutOverlays(OverlayState* state) {
  if (!state || !state->parent || !IsWindow(state->parent)) return;

  HWND parent = state->parent;
  RECT client{};
  if (!GetClientRect(parent, &client)) return;
  const int clientWidth = std::max(0, static_cast<int>(client.right - client.left));
  const int clientHeight = std::max(0, static_cast<int>(client.bottom - client.top));

  const UINT dpi = GetDpiForWindow(parent);
  const double dpiScale = static_cast<double>(dpi > 0 ? dpi : 96) / 96.0;
  const double zoom = (std::isfinite(state->pageZoom) && state->pageZoom > 0.0)
                          ? state->pageZoom
                          : 1.0;
  const double scale = dpiScale * zoom;
  const LONG style = GetWindowLongW(parent, GWL_STYLE);
  const bool visible = IsWindowVisible(parent) != FALSE && !IsIconic(parent);

  if (state->maxOverlay) {
    const bool canShow =
        visible && state->hasRect && (style & WS_MAXIMIZEBOX) != 0 &&
        state->cssWidth > 0.0 && state->cssHeight > 0.0;
    if (!canShow) {
      setChildVisible(state->maxOverlay, false);
      state->maxVisible = false;
    } else {
      const double rightEdgeCss = state->cssRight + state->cssWidth;
      const int rightEdge = clientWidth - static_cast<int>(std::lround(state->cssRight * scale));
      const int leftEdge =
          clientWidth - static_cast<int>(std::lround(rightEdgeCss * scale));
      int x = std::clamp(leftEdge, 0, std::max(0, clientWidth - 1));
      int width = std::max(1, rightEdge - leftEdge);
      if (x + width > clientWidth) width = std::max(1, clientWidth - x);
      int y = std::clamp(
          static_cast<int>(std::lround(state->cssTop * scale)), 0,
          std::max(0, clientHeight - 1));
      int height = std::max(1, static_cast<int>(std::lround(state->cssHeight * scale)));
      if (y + height > clientHeight) height = std::max(1, clientHeight - y);

      if (!state->maxVisible || state->maxX != x || state->maxY != y ||
          state->maxW != width || state->maxH != height) {
        SetWindowPos(state->maxOverlay, HWND_TOP, x, y, width, height,
                     SWP_NOACTIVATE | SWP_SHOWWINDOW);
        state->maxVisible = true;
        state->maxX = x;
        state->maxY = y;
        state->maxW = width;
        state->maxH = height;
      }
    }
  }

  if (state->topResize) {
    const bool canResize =
        visible && !IsZoomed(parent) && (style & WS_THICKFRAME) != 0 && clientWidth > 0;
    if (!canResize) {
      setChildVisible(state->topResize, false);
      state->topVisible = false;
    } else {
      int stripHeight = GetSystemMetricsForDpi(SM_CYSIZEFRAME, dpi) +
                        GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
      if (stripHeight <= 0) stripHeight = 4;
      stripHeight = std::min(stripHeight, std::max(1, clientHeight));
      if (!state->topVisible || state->topW != clientWidth || state->topH != stripHeight) {
        // Keep the resize strip above sibling overlays so the top edge still
        // works over the maximize button, matching a native caption frame.
        SetWindowPos(state->topResize, HWND_TOP, 0, 0, clientWidth, stripHeight,
                     SWP_NOACTIVATE | SWP_SHOWWINDOW);
        state->topVisible = true;
        state->topW = clientWidth;
        state->topH = stripHeight;
      }
    }
  }
}

void destroyOverlaysAndState(OverlayState* state) {
  if (!state) return;
  if (g_state == state) g_state = nullptr;

  if (state->parent && IsWindow(state->parent)) {
    RemoveWindowSubclass(state->parent, parentSubclassProc, kParentSubclassId);
  }
  if (state->maxOverlay && IsWindow(state->maxOverlay)) {
    SetWindowLongPtrW(state->maxOverlay, GWLP_USERDATA, 0);
    DestroyWindow(state->maxOverlay);
  }
  if (state->topResize && IsWindow(state->topResize)) {
    SetWindowLongPtrW(state->topResize, GWLP_USERDATA, 0);
    DestroyWindow(state->topResize);
  }
  delete state;
}

void invokeMaximizeToggle(OverlayState* state) {
  if (!state || !state->parent || !IsWindow(state->parent)) return;
  const WPARAM command = IsZoomed(state->parent) ? SC_RESTORE : SC_MAXIMIZE;
  PostMessageW(state->parent, WM_SYSCOMMAND, command, 0);
}

LRESULT CALLBACK maxOverlayProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
  OverlayState* state = stateFromWindow(hwnd);

  switch (msg) {
    case WM_NCHITTEST: {
      if (!state || !IsWindow(state->parent)) return HTCLIENT;
      const LONG style = GetWindowLongW(state->parent, GWL_STYLE);
      if ((style & WS_MAXIMIZEBOX) == 0) return HTCLIENT;
      return HTMAXBUTTON;
    }

    case WM_NCMOUSEMOVE:
      if (state) {
        trackOverlayLeave(hwnd, true);
        setHovered(state, true);
      }
      return 0;

    case WM_MOUSEMOVE:
      if (state) {
        trackOverlayLeave(hwnd, false);
        setHovered(state, true);
      }
      return 0;

    case WM_NCMOUSELEAVE:
    case WM_MOUSELEAVE:
      if (state) setHovered(state, false);
      return 0;

    case WM_NCLBUTTONDOWN:
    case WM_NCLBUTTONDBLCLK:
      if (state) {
        setPressed(state, true);
        return 0;
      }
      break;

    case WM_NCLBUTTONUP:
      if (state) {
        const bool wasPressed = state->pressed;
        const bool inside = cursorInsideWindow(hwnd);
        state->pressed = false;
        state->hovered = wasPressed && inside ? false : inside;
        notifyOverlayState(state);
        if (wasPressed && inside) invokeMaximizeToggle(state);
        return 0;
      }
      break;

    case WM_LBUTTONDOWN:
    case WM_LBUTTONDBLCLK:
      if (state) {
        setPressed(state, true);
        return 0;
      }
      break;

    case WM_LBUTTONUP:
      if (state) {
        const bool wasPressed = state->pressed;
        const bool inside = cursorInsideWindow(hwnd);
        state->pressed = false;
        state->hovered = wasPressed && inside ? false : inside;
        notifyOverlayState(state);
        if (wasPressed && inside) invokeMaximizeToggle(state);
        return 0;
      }
      break;

    case WM_CAPTURECHANGED:
      if (state && reinterpret_cast<HWND>(lParam) != hwnd) {
        setPressed(state, false);
      }
      break;

    case WM_ERASEBKGND:
      return 1;

    case WM_PAINT: {
      PAINTSTRUCT paint{};
      BeginPaint(hwnd, &paint);
      EndPaint(hwnd, &paint);
      return 0;
    }

    case WM_NCDESTROY:
      if (state && state->maxOverlay == hwnd) {
        state->maxOverlay = nullptr;
        state->maxVisible = false;
      }
      SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
      return DefWindowProcW(hwnd, msg, wParam, lParam);
  }

  return DefWindowProcW(hwnd, msg, wParam, lParam);
}

LRESULT CALLBACK topResizeProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
  OverlayState* state = stateFromWindow(hwnd);

  switch (msg) {
    case WM_NCHITTEST: {
      if (!state || !IsWindow(state->parent)) return HTTRANSPARENT;
      const LONG style = GetWindowLongW(state->parent, GWL_STYLE);
      if (IsZoomed(state->parent) || (style & WS_THICKFRAME) == 0) return HTCLIENT;
      return HTTOP;
    }

    case WM_SETCURSOR:
      SetCursor(LoadCursorW(nullptr, IDC_SIZENS));
      return TRUE;

    case WM_NCLBUTTONDOWN:
    case WM_LBUTTONDOWN: {
      if (!state || !state->parent || !IsWindow(state->parent)) break;
      if (IsZoomed(state->parent)) break;
      POINT cursor{};
      if (!GetCursorPos(&cursor)) break;
      ReleaseCapture();
      SendMessageW(state->parent, WM_NCLBUTTONDOWN, static_cast<WPARAM>(HTTOP),
                   MAKELPARAM(cursor.x, cursor.y));
      return 0;
    }

    case WM_ERASEBKGND:
      return 1;

    case WM_PAINT: {
      PAINTSTRUCT paint{};
      BeginPaint(hwnd, &paint);
      EndPaint(hwnd, &paint);
      return 0;
    }

    case WM_NCDESTROY:
      if (state && state->topResize == hwnd) {
        state->topResize = nullptr;
        state->topVisible = false;
      }
      SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
      return DefWindowProcW(hwnd, msg, wParam, lParam);
  }

  return DefWindowProcW(hwnd, msg, wParam, lParam);
}

LRESULT CALLBACK parentSubclassProc(
    HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam, UINT_PTR id, DWORD_PTR refData) {
  auto* state = reinterpret_cast<OverlayState*>(refData);

  if (msg == WM_NCDESTROY) {
    RemoveWindowSubclass(hwnd, parentSubclassProc, id);
    if (g_state == state) g_state = nullptr;
    if (state) {
      if (state->maxOverlay && IsWindow(state->maxOverlay)) {
        SetWindowLongPtrW(state->maxOverlay, GWLP_USERDATA, 0);
        DestroyWindow(state->maxOverlay);
      }
      if (state->topResize && IsWindow(state->topResize)) {
        SetWindowLongPtrW(state->topResize, GWLP_USERDATA, 0);
        DestroyWindow(state->topResize);
      }
      delete state;
    }
    return DefSubclassProc(hwnd, msg, wParam, lParam);
  }

  const LRESULT result = DefSubclassProc(hwnd, msg, wParam, lParam);
  if (state && g_state == state) {
    if (msg == WM_GETMINMAXINFO) {
      auto* info = reinterpret_cast<MINMAXINFO*>(lParam);
      if (info) {
        const UINT dpi = GetDpiForWindow(hwnd);
        const double scale = static_cast<double>(dpi > 0 ? dpi : 96) / 96.0;
        if (state->minWidthCss > 0.0) {
          const LONG minimum = static_cast<LONG>(std::lround(state->minWidthCss * scale));
          info->ptMinTrackSize.x = std::max(info->ptMinTrackSize.x, minimum);
        }
        if (state->minHeightCss > 0.0) {
          const LONG minimum = static_cast<LONG>(std::lround(state->minHeightCss * scale));
          info->ptMinTrackSize.y = std::max(info->ptMinTrackSize.y, minimum);
        }
      }
    }
    switch (msg) {
      case WM_SIZE:
      case WM_DPICHANGED:
      case WM_WINDOWPOSCHANGED:
      case WM_SHOWWINDOW:
      case WM_STYLECHANGED:
      case WM_ACTIVATE:
        layoutOverlays(state);
        break;
      default:
        break;
    }
  }
  return result;
}

struct AttachRequest {
  HWND parent = nullptr;
  OverlayNotifyFn notify = nullptr;
  int attached = 0;
};

void attachOnUiThread(void* context) {
  auto* request = static_cast<AttachRequest*>(context);
  request->attached = 0;
  if (!request->parent || !IsWindow(request->parent)) return;

  if (g_state) {
    destroyOverlaysAndState(g_state);
  }
  if (!registerOverlayClasses()) return;

  auto* state = new OverlayState();
  state->parent = request->parent;
  state->notify = request->notify;
  state->pageZoom = 1.0;

  // WS_EX_LAYERED with a global alpha of 1/255 keeps the native hit-test
  // surface without hiding the HTML button rendered by WebView2 underneath.
  HWND maxOverlay = CreateWindowExW(
      WS_EX_LAYERED, kMaxOverlayClass, L"", WS_CHILD | WS_CLIPSIBLINGS, 0, 0, 0, 0,
      state->parent, nullptr, g_module, nullptr);
  if (!maxOverlay) {
    delete state;
    return;
  }
  SetLayeredWindowAttributes(maxOverlay, 0, 1, LWA_ALPHA);
  SetWindowLongPtrW(maxOverlay, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(state));
  state->maxOverlay = maxOverlay;

  HWND topResize = CreateWindowExW(
      WS_EX_LAYERED, kTopResizeClass, L"", WS_CHILD | WS_CLIPSIBLINGS, 0, 0, 0, 0,
      state->parent, nullptr, g_module, nullptr);
  if (topResize) {
    SetLayeredWindowAttributes(topResize, 0, 1, LWA_ALPHA);
    SetWindowLongPtrW(topResize, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(state));
    state->topResize = topResize;
  }

  if (!SetWindowSubclass(
          state->parent, parentSubclassProc, kParentSubclassId,
          reinterpret_cast<DWORD_PTR>(state))) {
    SetWindowLongPtrW(maxOverlay, GWLP_USERDATA, 0);
    DestroyWindow(maxOverlay);
    if (topResize) {
      SetWindowLongPtrW(topResize, GWLP_USERDATA, 0);
      DestroyWindow(topResize);
    }
    delete state;
    return;
  }

  g_state = state;
  layoutOverlays(state);
  request->attached = 1;
}

struct UpdateRequest {
  HWND parent = nullptr;
  bool hasRect = false;
  double cssTop = 0.0;
  double cssRight = 0.0;
  double cssWidth = 0.0;
  double cssHeight = 0.0;
  double pageZoom = 1.0;
  double minWidthCss = 0.0;
  double minHeightCss = 0.0;
};

void updateOnUiThread(void* context) {
  auto* request = static_cast<UpdateRequest*>(context);
  if (!g_state || g_state->parent != request->parent) return;
  g_state->hasRect = request->hasRect;
  g_state->cssTop = request->cssTop;
  g_state->cssRight = request->cssRight;
  g_state->cssWidth = request->cssWidth;
  g_state->cssHeight = request->cssHeight;
  g_state->pageZoom = request->pageZoom;
  g_state->minWidthCss = request->minWidthCss;
  g_state->minHeightCss = request->minHeightCss;
  layoutOverlays(g_state);
}

void detachOnUiThread(void* context) {
  auto* request = static_cast<AttachRequest*>(context);
  if (!g_state || g_state->parent != request->parent) return;
  destroyOverlaysAndState(g_state);
}

}  // namespace

extern "C" __declspec(dllexport) int cheeseWindowOverlayAttach(
    void* parentWindow, void* notifyCallback) {
  AttachRequest request;
  request.parent = static_cast<HWND>(parentWindow);
  request.notify = reinterpret_cast<OverlayNotifyFn>(notifyCallback);
  if (!request.parent) return 0;
  if (!runOnUiThread(attachOnUiThread, &request)) return 0;
  return request.attached;
}

extern "C" __declspec(dllexport) void cheeseWindowOverlayUpdate(
    void* parentWindow, int hasRect, double cssTop, double cssRight, double cssWidth,
    double cssHeight, double pageZoom, double minWidthCss, double minHeightCss) {
  if (!parentWindow) return;
  UpdateRequest request;
  request.parent = static_cast<HWND>(parentWindow);
  request.hasRect = hasRect != 0;
  request.cssTop = cssTop;
  request.cssRight = cssRight;
  request.cssWidth = cssWidth;
  request.cssHeight = cssHeight;
  request.pageZoom = pageZoom;
  request.minWidthCss = minWidthCss;
  request.minHeightCss = minHeightCss;
  runOnUiThread(updateOnUiThread, &request);
}

extern "C" __declspec(dllexport) void cheeseWindowOverlayDetach(void* parentWindow) {
  if (!parentWindow) return;
  AttachRequest request;
  request.parent = static_cast<HWND>(parentWindow);
  runOnUiThread(detachOnUiThread, &request);
}

BOOL WINAPI DllMain(HINSTANCE instance, DWORD reason, LPVOID reserved) {
  (void)reserved;
  if (reason == DLL_PROCESS_ATTACH) {
    g_module = instance;
  }
  return TRUE;
}
