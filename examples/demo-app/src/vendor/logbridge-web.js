// LogBridge Standalone SDK (Zero Dependencies — copy directly into your app project)
var __defProp = Object.defineProperty;
var __defProps = Object.defineProperties;
var __getOwnPropDescs = Object.getOwnPropertyDescriptors;
var __getOwnPropSymbols = Object.getOwnPropertySymbols;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __propIsEnum = Object.prototype.propertyIsEnumerable;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __spreadValues = (a, b) => {
  for (var prop in b || (b = {}))
    if (__hasOwnProp.call(b, prop))
      __defNormalProp(a, prop, b[prop]);
  if (__getOwnPropSymbols)
    for (var prop of __getOwnPropSymbols(b)) {
      if (__propIsEnum.call(b, prop))
        __defNormalProp(a, prop, b[prop]);
    }
  return a;
};
var __spreadProps = (a, b) => __defProps(a, __getOwnPropDescs(b));
var __objRest = (source, exclude) => {
  var target = {};
  for (var prop in source)
    if (__hasOwnProp.call(source, prop) && exclude.indexOf(prop) < 0)
      target[prop] = source[prop];
  if (source != null && __getOwnPropSymbols)
    for (var prop of __getOwnPropSymbols(source)) {
      if (exclude.indexOf(prop) < 0 && __propIsEnum.call(source, prop))
        target[prop] = source[prop];
    }
  return target;
};
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
var __async = (__this, __arguments, generator) => {
  return new Promise((resolve, reject) => {
    var fulfilled = (value) => {
      try {
        step(generator.next(value));
      } catch (e) {
        reject(e);
      }
    };
    var rejected = (value) => {
      try {
        step(generator.throw(value));
      } catch (e) {
        reject(e);
      }
    };
    var step = (x) => x.done ? resolve(x.value) : Promise.resolve(x.value).then(fulfilled, rejected);
    step((generator = generator.apply(__this, __arguments)).next());
  });
};

// packages/sdk-core/dist/id.js
function createId(prefix = "id") {
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36);
  return `${prefix}-${ts}-${rand}`;
}
function createTraceId() {
  const rand = Math.random().toString(16).slice(2, 10);
  return `tr-${rand}`;
}

// packages/sdk-core/dist/serializer.js
var DEFAULT_OPTS = {
  maxDepth: 12,
  maxStringLength: 8e3,
  maxArrayLength: 200,
  maxKeys: 100
};
function safeSerialize(value, options) {
  const opts = __spreadValues(__spreadValues({}, DEFAULT_OPTS), options);
  const seen = /* @__PURE__ */ new WeakSet();
  function walk(val, depth) {
    if (val === null || val === void 0)
      return val;
    const type = typeof val;
    if (type === "boolean" || type === "number")
      return val;
    if (type === "bigint")
      return `${val.toString()}n`;
    if (type === "symbol")
      return val.toString();
    if (type === "function") {
      const fn = val;
      return `[Function ${fn.name || "anonymous"}]`;
    }
    if (type === "string") {
      const str = val;
      return str.length > opts.maxStringLength ? `${str.slice(0, opts.maxStringLength)}... [truncated ${str.length - opts.maxStringLength} chars]` : str;
    }
    if (val instanceof Error) {
      return {
        __type: "Error",
        name: val.name,
        message: val.message,
        stack: val.stack
      };
    }
    if (val instanceof Date) {
      return val.toISOString();
    }
    if (val instanceof RegExp) {
      return val.toString();
    }
    if (depth >= opts.maxDepth) {
      return Array.isArray(val) ? `[Array(${val.length})]` : "[Object]";
    }
    if (typeof val === "object") {
      const obj = val;
      if (seen.has(obj))
        return "[Circular]";
      seen.add(obj);
      try {
        if (val instanceof Map) {
          const entries = {};
          let count = 0;
          for (const [k, v] of val.entries()) {
            if (count >= opts.maxKeys)
              break;
            entries[String(k)] = walk(v, depth + 1);
            count++;
          }
          return { __type: "Map", size: val.size, entries };
        }
        if (val instanceof Set) {
          const items = [];
          for (const item of val.values()) {
            if (items.length >= opts.maxArrayLength)
              break;
            items.push(walk(item, depth + 1));
          }
          return { __type: "Set", size: val.size, items };
        }
        if (Array.isArray(val)) {
          const sliced = val.slice(0, opts.maxArrayLength).map((item) => walk(item, depth + 1));
          if (val.length > opts.maxArrayLength) {
            sliced.push(`... [+${val.length - opts.maxArrayLength} items]`);
          }
          return sliced;
        }
        const out = {};
        let keys = [];
        try {
          keys = Object.keys(obj);
        } catch (e) {
          return "[Unserializable Object]";
        }
        const limit = Math.min(keys.length, opts.maxKeys);
        for (let i = 0; i < limit; i++) {
          const k = keys[i];
          try {
            out[k] = walk(obj[k], depth + 1);
          } catch (e) {
            out[k] = "[Getter Error]";
          }
        }
        if (keys.length > opts.maxKeys) {
          out.__truncatedKeys = keys.length - opts.maxKeys;
        }
        return out;
      } finally {
        seen.delete(obj);
      }
    }
    return String(val);
  }
  return walk(value, 0);
}
function formatArgsPreview(args) {
  return args.map((arg) => {
    if (typeof arg === "string")
      return arg;
    if (arg instanceof Error)
      return `${arg.name}: ${arg.message}`;
    try {
      const s = JSON.stringify(safeSerialize(arg, { maxDepth: 3, maxStringLength: 200 }));
      return s.length > 260 ? `${s.slice(0, 260)}...` : s;
    } catch (e) {
      return String(arg);
    }
  }).join(" ");
}

// packages/sdk-core/dist/client.js
function createStandardSocketFactory() {
  return (url) => {
    const ws = new WebSocket(url);
    return {
      send: (data) => ws.send(data),
      close: () => ws.close(),
      onOpen: (cb) => {
        ws.onopen = () => cb();
      },
      onMessage: (cb) => {
        ws.onmessage = (evt) => {
          const text = typeof evt.data === "string" ? evt.data : String(evt.data);
          cb(text);
        };
      },
      onClose: (cb) => {
        ws.onclose = (evt) => cb(typeof (evt == null ? void 0 : evt.code) === "number" ? evt.code : void 0);
      },
      onError: (cb) => {
        ws.onerror = (err) => cb(err);
      }
    };
  };
}
var LogBridgeClient = class {
  constructor(options) {
    __publicField(this, "clientId");
    __publicField(this, "options");
    __publicField(this, "socket", null);
    __publicField(this, "pairingToken");
    __publicField(this, "isConnected", false);
    __publicField(this, "isDestroyed", false);
    __publicField(this, "reconnectAttempts", 0);
    __publicField(this, "reconnectTimer", null);
    __publicField(this, "heartbeatTimer", null);
    __publicField(this, "flushTimer", null);
    __publicField(this, "logQueue", []);
    __publicField(this, "methods", /* @__PURE__ */ new Map());
    __publicField(this, "originalConsole", {});
    __publicField(this, "consoleHooked", false);
    __publicField(this, "autoClientId");
    var _a, _b, _c;
    this.autoClientId = !options.clientId;
    this.clientId = options.clientId || createId(options.platform);
    this.options = __spreadProps(__spreadValues({}, options), {
      appName: options.appName || "App",
      enabled: (_a = options.enabled) != null ? _a : true,
      maxQueueSize: (_b = options.maxQueueSize) != null ? _b : 500,
      flushIntervalMs: (_c = options.flushIntervalMs) != null ? _c : 120
    });
    if (this.options.enabled) {
      if (options.hookConsole !== false) {
        this.installConsoleHook();
      }
      this.startFlushLoop();
      this.connect();
    }
  }
  get connected() {
    return this.isConnected;
  }
  connect() {
    if (!this.options.enabled || this.isDestroyed)
      return;
    if (this.socket)
      return;
    const separator = this.options.serverUrl.includes("?") ? "&" : "?";
    const fullUrl = `${this.options.serverUrl}${separator}role=client&clientId=${encodeURIComponent(this.clientId)}`;
    const factory = this.options.socketFactory || createStandardSocketFactory();
    let sock;
    try {
      sock = factory(fullUrl);
    } catch (e) {
      this.scheduleReconnect();
      return;
    }
    this.socket = sock;
    sock.onOpen(() => {
      if (this.socket !== sock || this.isDestroyed)
        return;
      this.sendMessage({
        type: "client:hello",
        payload: {
          clientId: this.clientId,
          autoClientId: this.autoClientId,
          pairing: this.options.onPairingCode ? { token: this.pairingToken } : void 0,
          deviceName: this.options.deviceName,
          appName: this.options.appName,
          platform: this.options.platform,
          os: this.options.os,
          appVersion: this.options.appVersion,
          userAgent: this.options.userAgent,
          methods: this.getMethodDescriptors()
        }
      });
      if (!this.options.waitForWelcome && !this.options.onPairingCode)
        this.markConnected();
    });
    sock.onMessage((raw) => {
      if (this.socket !== sock || this.isDestroyed)
        return;
      try {
        const msg = JSON.parse(raw);
        this.handleHubMessage(msg);
      } catch (e) {
      }
    });
    sock.onClose((code) => {
      if (this.socket !== sock)
        return;
      if (code === 4e3) {
        this.destroy();
        return;
      }
      this.cleanupSocket();
      this.scheduleReconnect();
      this.notifyConnectionChange("connecting");
    });
    sock.onError(() => {
    });
  }
  destroy() {
    if (this.isDestroyed)
      return;
    if (this.pairingToken)
      this.sendMessage({ type: "pair:end" });
    this.pairingToken = void 0;
    this.isDestroyed = true;
    this.uninstallConsoleHook();
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.cleanupSocket();
    this.notifyConnectionChange("stopped");
  }
  notifyConnectionChange(state) {
    var _a, _b;
    try {
      (_b = (_a = this.options).onConnectionChange) == null ? void 0 : _b.call(_a, state);
    } catch (e) {
    }
  }
  registerMethod(reg) {
    this.methods.set(reg.name, reg);
    this.syncMethodsToHub();
    return () => this.unregisterMethod(reg.name);
  }
  unregisterMethod(name) {
    if (this.methods.delete(name)) {
      this.syncMethodsToHub();
    }
  }
  getMethodDescriptors() {
    return Array.from(this.methods.values()).map((_a) => {
      var _b = _a, { handler: _handler } = _b, desc = __objRest(_b, ["handler"]);
      return desc;
    });
  }
  log(level, message, extra) {
    if (!this.options.enabled)
      return;
    if (this.options.onPairingCode && !this.pairingToken)
      return;
    const payloadSerializeOpts = (extra == null ? void 0 : extra.category) === "network" ? { maxDepth: 16, maxArrayLength: 500, maxKeys: 200, maxStringLength: 16e3 } : void 0;
    let payload;
    if ((extra == null ? void 0 : extra.payload) !== void 0) {
      if (this.options.fullNetworkPayload && extra.category === "network") {
        try {
          payload = JSON.parse(JSON.stringify(extra.payload));
        } catch (e) {
          payload = safeSerialize(extra.payload, payloadSerializeOpts);
        }
      } else {
        payload = safeSerialize(extra.payload, payloadSerializeOpts);
      }
    }
    const entry = {
      id: createId("log"),
      ts: Date.now(),
      clientId: this.clientId,
      deviceName: this.options.deviceName,
      platform: this.options.platform,
      level,
      category: (extra == null ? void 0 : extra.category) || "console",
      message,
      args: (extra == null ? void 0 : extra.args) ? safeSerialize(extra.args) : void 0,
      payload,
      stack: extra == null ? void 0 : extra.stack,
      traceId: extra == null ? void 0 : extra.traceId
    };
    this.logQueue.push(entry);
    if (this.logQueue.length > this.options.maxQueueSize) {
      this.logQueue.splice(0, this.logQueue.length - this.options.maxQueueSize);
    }
    if (this.logQueue.length >= 20) {
      this.flush();
    }
  }
  logNetwork(network, traceId) {
    var _a;
    const isErr = Boolean(network.error) || typeof network.status === "number" && network.status >= 400;
    const isSlow = typeof network.durationMs === "number" && network.durationMs >= 1e3;
    const level = isErr ? "error" : isSlow ? "warn" : "info";
    const statusLabel = network.error ? `ERR: ${network.error}` : `${(_a = network.status) != null ? _a : 0}`;
    const durationLabel = network.durationMs !== void 0 ? ` (${network.durationMs}ms)` : "";
    const label = network.rpcMethod ? `${network.url} [${network.rpcMethod}]` : network.url;
    this.log(level, `${network.method.toUpperCase()} ${label} ${statusLabel}${durationLabel}`, {
      category: "network",
      payload: network,
      traceId
    });
  }
  logBridge(bridge, traceId) {
    const level = bridge.error ? "error" : "info";
    const duration = bridge.durationMs !== void 0 ? ` \u8017\u65F6 ${bridge.durationMs}ms` : "";
    const status = bridge.error ? ` \u5931\u8D25: ${bridge.error}` : " OK";
    this.log(level, `${bridge.namespace}.${bridge.method}()${duration}${status}`, {
      category: "bridge",
      payload: bridge,
      traceId
    });
  }
  logError(err, contextMessage) {
    const errorObj = err instanceof Error ? err : new Error(String(err));
    const msg = contextMessage ? `${contextMessage}: ${errorObj.message}` : `${errorObj.name}: ${errorObj.message}`;
    this.log("error", msg, {
      category: "error",
      stack: errorObj.stack,
      payload: safeSerialize(errorObj)
    });
  }
  /**
   * Wrap a JSBridge or App service object so every method invocation is automatically
   * captured with args, return value, async duration, and error into the JSBridge channel.
   */
  traceObject(target, namespace = "JSBridge") {
    const self = this;
    const wrapFn = (fn, methodName, owner) => {
      return function(...args) {
        const startedAt = Date.now();
        try {
          const ret = fn.apply(this || owner, args);
          if (ret && typeof ret.then === "function") {
            return ret.then((resolved) => {
              self.logBridge({
                namespace,
                method: methodName,
                args: safeSerialize(args),
                result: safeSerialize(resolved),
                durationMs: Date.now() - startedAt
              });
              return resolved;
            }, (err) => {
              self.logBridge({
                namespace,
                method: methodName,
                args: safeSerialize(args),
                error: err instanceof Error ? err.message : String(err),
                durationMs: Date.now() - startedAt
              });
              throw err;
            });
          }
          self.logBridge({
            namespace,
            method: methodName,
            args: safeSerialize(args),
            result: safeSerialize(ret),
            durationMs: Date.now() - startedAt
          });
          return ret;
        } catch (err) {
          self.logBridge({
            namespace,
            method: methodName,
            args: safeSerialize(args),
            error: err instanceof Error ? err.message : String(err),
            durationMs: Date.now() - startedAt
          });
          throw err;
        }
      };
    };
    if (typeof Proxy !== "function") {
      const wrapped = {};
      for (const key of Object.keys(target)) {
        const val = target[key];
        wrapped[key] = typeof val === "function" ? wrapFn(val, key, target) : val;
      }
      return wrapped;
    }
    return new Proxy(target, {
      get(obj, prop, receiver) {
        const value = Reflect.get(obj, prop, receiver);
        if (typeof value !== "function")
          return value;
        return wrapFn(value, String(prop), obj);
      }
    });
  }
  installConsoleHook() {
    if (this.consoleHooked || typeof console === "undefined")
      return;
    const levels = [
      { method: "debug", level: "debug" },
      { method: "log", level: "info" },
      { method: "info", level: "info" },
      { method: "warn", level: "warn" },
      { method: "error", level: "error" }
    ];
    for (const { method, level } of levels) {
      const orig = console[method];
      if (typeof orig !== "function")
        continue;
      const boundOrig = orig.bind(console);
      this.originalConsole[method] = boundOrig;
      console[method] = (...args) => {
        boundOrig(...args);
        const firstErr = args.find((a) => a instanceof Error);
        this.log(level, formatArgsPreview(args), {
          category: "console",
          args,
          stack: firstErr == null ? void 0 : firstErr.stack
        });
      };
    }
    this.consoleHooked = true;
  }
  uninstallConsoleHook() {
    if (!this.consoleHooked || typeof console === "undefined")
      return;
    if (this.originalConsole.debug)
      console.debug = this.originalConsole.debug;
    if (this.originalConsole.log)
      console.log = this.originalConsole.log;
    if (this.originalConsole.info)
      console.info = this.originalConsole.info;
    if (this.originalConsole.warn)
      console.warn = this.originalConsole.warn;
    if (this.originalConsole.error)
      console.error = this.originalConsole.error;
    this.originalConsole = {};
    this.consoleHooked = false;
  }
  flush() {
    if (!this.isConnected || this.logQueue.length === 0)
      return;
    const batch = this.logQueue.splice(0, 50);
    this.sendMessage({
      type: "log:batch",
      payload: { entries: batch }
    });
  }
  handleHubMessage(msg) {
    return __async(this, null, function* () {
      var _a, _b, _c, _d, _e;
      if (msg.type === "hub:replaced") {
        this.destroy();
        return;
      }
      if (!this.isConnected) {
        if (msg.type === "pair:code") {
          this.pairingToken = void 0;
          this.logQueue = [];
          (_b = (_a = this.options).onPairingCode) == null ? void 0 : _b.call(_a, msg.payload.code, msg.payload.ttl);
          return;
        }
        if (msg.type === "hub:welcome" && ((_c = msg.payload) == null ? void 0 : _c.clientId) === this.clientId) {
          if (this.options.onPairingCode && !msg.payload.pairingToken)
            return;
          this.pairingToken = msg.payload.pairingToken;
          const grant = msg.payload.nativeGrant;
          if (this.options.onPairingCode && this.pairingToken && grant) {
            try {
              (_e = (_d = this.options).onNativeGrant) == null ? void 0 : _e.call(_d, grant.token, grant.ttlMs);
            } catch (e) {
            }
          }
          this.markConnected();
          this.syncMethodsToHub();
        }
        return;
      }
      if (msg.type === "rpc:request") {
        yield this.executeRpc(msg.payload);
      }
    });
  }
  markConnected() {
    this.isConnected = true;
    this.reconnectAttempts = 0;
    this.startHeartbeat();
    this.flush();
    this.notifyConnectionChange("connected");
  }
  executeRpc(req) {
    return __async(this, null, function* () {
      const startedAt = Date.now();
      const reg = this.methods.get(req.method);
      if (!reg) {
        this.sendMessage({
          type: "rpc:response",
          payload: {
            callId: req.callId,
            clientId: this.clientId,
            method: req.method,
            ok: false,
            error: `Method "${req.method}" is not registered on client "${this.options.deviceName}"`,
            durationMs: Date.now() - startedAt,
            ts: Date.now()
          }
        });
        return;
      }
      try {
        const result = yield reg.handler(req.params);
        const durationMs = Date.now() - startedAt;
        this.sendMessage({
          type: "rpc:response",
          payload: {
            callId: req.callId,
            clientId: this.clientId,
            method: req.method,
            ok: true,
            result: safeSerialize(result),
            durationMs,
            ts: Date.now()
          }
        });
      } catch (err) {
        const durationMs = Date.now() - startedAt;
        const errMsg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
        this.sendMessage({
          type: "rpc:response",
          payload: {
            callId: req.callId,
            clientId: this.clientId,
            method: req.method,
            ok: false,
            error: errMsg,
            durationMs,
            ts: Date.now()
          }
        });
      }
    });
  }
  syncMethodsToHub() {
    if (!this.isConnected)
      return;
    this.sendMessage({
      type: "client:methods",
      payload: {
        clientId: this.clientId,
        methods: this.getMethodDescriptors()
      }
    });
  }
  sendMessage(msg) {
    if (!this.socket || !this.isConnected && msg.type !== "client:hello")
      return;
    try {
      this.socket.send(JSON.stringify(msg));
    } catch (e) {
    }
  }
  startFlushLoop() {
    if (this.flushTimer)
      return;
    this.flushTimer = setInterval(() => {
      this.flush();
    }, this.options.flushIntervalMs);
  }
  startHeartbeat() {
    if (this.heartbeatTimer)
      clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      this.sendMessage({ type: "ping", ts: Date.now() });
    }, 15e3);
  }
  cleanupSocket() {
    this.isConnected = false;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.socket) {
      try {
        const socket = this.socket;
        this.socket = null;
        socket.close();
      } catch (e) {
      }
    }
  }
  scheduleReconnect() {
    if (this.isDestroyed || this.reconnectTimer)
      return;
    const delay = Math.min(1e3 * Math.pow(1.6, this.reconnectAttempts), 1e4);
    this.reconnectAttempts++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }
};

// packages/sdk-web/src/index.ts
function detectWebDeviceName() {
  if (typeof navigator === "undefined") return "WebView Client";
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return "iPhone WebView";
  if (/iPad/i.test(ua)) return "iPad WebView";
  if (/Android/i.test(ua)) return "Android WebView";
  if (/Mac OS X/i.test(ua)) return "macOS WebView";
  if (/Windows/i.test(ua)) return "Windows WebView";
  return "Web Browser";
}
var MAX_JSON_PARSE_LENGTH = 2e5;
var MAX_TEXT_FALLBACK_LENGTH = 8e3;
function parseMaybeJson(text) {
  const fullText = String(text || "");
  const trimmed = fullText.trim();
  if (!trimmed) return "";
  if (trimmed.length <= MAX_JSON_PARSE_LENGTH && (trimmed.startsWith("{") && trimmed.endsWith("}") || trimmed.startsWith("[") && trimmed.endsWith("]"))) {
    try {
      return JSON.parse(trimmed);
    } catch (e) {
    }
  }
  if (fullText.length > MAX_TEXT_FALLBACK_LENGTH) {
    return `${fullText.slice(0, MAX_TEXT_FALLBACK_LENGTH)}... [truncated ${fullText.length - MAX_TEXT_FALLBACK_LENGTH} chars]`;
  }
  return fullText;
}
var WebClient = class extends LogBridgeClient {
  constructor() {
    super(...arguments);
    __publicField(this, "cleanups", []);
  }
  destroy() {
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    super.destroy();
  }
};
function initWebLogBridge(options) {
  const client = new WebClient(__spreadProps(__spreadValues({}, options), {
    platform: "webview",
    deviceName: options.deviceName || detectWebDeviceName(),
    userAgent: typeof navigator !== "undefined" ? navigator.userAgent : void 0
  }));
  if (!client.options.enabled || typeof window === "undefined") {
    return client;
  }
  if (options.hookErrors !== false) {
    const onError = (event) => {
      var _a, _b;
      const target = event.target;
      if (target instanceof HTMLScriptElement || target instanceof HTMLLinkElement || target instanceof HTMLImageElement) {
        const source = target instanceof HTMLLinkElement ? target.href : target instanceof HTMLImageElement ? target.currentSrc || target.src : target.src;
        if (!source) return;
        const url = source.replace(new RegExp("^(data|blob):.*", "is"), "$1:[omitted]").split(/[?#]/)[0];
        client.log("error", `\u8D44\u6E90\u52A0\u8F7D\u5931\u8D25 [${target.tagName}] ${url}`, {
          category: "error",
          payload: { tag: target.tagName, url, page: location.pathname }
        });
        return;
      }
      if (!(event instanceof ErrorEvent)) return;
      const file = (_a = event.filename) == null ? void 0 : _a.split(/[?#]/)[0];
      const position = file ? ` (${file}:${event.lineno}:${event.colno})` : "";
      client.logError((_b = event.error) != null ? _b : event.message, `Window Error${position}`);
    };
    const onRejection = (event) => {
      client.logError(event.reason, "Unhandled Promise Rejection");
    };
    window.addEventListener("error", onError, true);
    window.addEventListener("unhandledrejection", onRejection);
    client.cleanups.push(() => {
      window.removeEventListener("error", onError, true);
      window.removeEventListener("unhandledrejection", onRejection);
    });
  }
  if (options.hookConsole !== false) {
    hookConsole(client);
  }
  if (options.hookNetwork !== false) {
    hookFetch(client);
    hookXhr(client);
  }
  if (options.registerBuiltins !== false) {
    client.registerMethod({
      name: "storage.getAll",
      group: "\u5185\u7F6E\u5DE5\u5177",
      description: "\u8BFB\u53D6\u5F53\u524D\u9875\u9762 localStorage / sessionStorage \u4E0E Cookie",
      sampleParams: { scope: "localStorage" },
      handler: (params) => {
        const scope = (params == null ? void 0 : params.scope) || "all";
        const readStore = (store) => {
          const out = {};
          for (let i = 0; i < store.length; i++) {
            const key = store.key(i);
            if (key) out[key] = store.getItem(key);
          }
          return out;
        };
        if (scope === "localStorage") return readStore(window.localStorage);
        if (scope === "sessionStorage") return readStore(window.sessionStorage);
        return {
          localStorage: readStore(window.localStorage),
          sessionStorage: readStore(window.sessionStorage),
          cookie: document.cookie
        };
      }
    });
    client.registerMethod({
      name: "storage.set",
      group: "\u5185\u7F6E\u5DE5\u5177",
      description: "\u5199\u5165 localStorage \u952E\u503C",
      sampleParams: { key: "debug_flag", value: "true" },
      handler: (params) => {
        var _a;
        if (!(params == null ? void 0 : params.key)) throw new Error("Missing required param: key");
        window.localStorage.setItem(params.key, String((_a = params.value) != null ? _a : ""));
        return { ok: true, key: params.key, value: window.localStorage.getItem(params.key) };
      }
    });
    client.registerMethod({
      name: "storage.clear",
      group: "\u5185\u7F6E\u5DE5\u5177",
      description: "\u6E05\u7A7A\u5F53\u524D\u57DF\u540D localStorage",
      sampleParams: {},
      handler: () => {
        const count = window.localStorage.length;
        window.localStorage.clear();
        return { cleared: count };
      }
    });
    client.registerMethod({
      name: "page.getInfo",
      group: "\u5185\u7F6E\u5DE5\u5177",
      description: "\u83B7\u53D6\u5F53\u524D WebView URL\u3001\u6807\u9898\u3001\u89C6\u53E3\u5C3A\u5BF8\u4E0E UserAgent",
      sampleParams: {},
      handler: () => ({
        href: window.location.href,
        pathname: window.location.pathname,
        hash: window.location.hash,
        title: document.title,
        viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
        userAgent: navigator.userAgent
      })
    });
    client.registerMethod({
      name: "page.reload",
      group: "\u5185\u7F6E\u5DE5\u5177",
      description: "\u8FDC\u7A0B\u5237\u65B0\u5F53\u524D WebView \u9875\u9762",
      sampleParams: {},
      handler: () => {
        setTimeout(() => window.location.reload(), 150);
        return { reloading: true };
      }
    });
    if (options.allowEval) {
      client.registerMethod({
        name: "debug.eval",
        group: "\u5185\u7F6E\u5DE5\u5177",
        description: "\u5728\u5F53\u524D WebView \u4E0A\u4E0B\u6587\u6267\u884C\u8C03\u8BD5\u8868\u8FBE\u5F0F\uFF08\u4EC5\u5F00\u53D1\u6A21\u5F0F\uFF09",
        sampleParams: { expression: "document.title" },
        handler: (params) => {
          if (!(params == null ? void 0 : params.expression)) throw new Error("Missing expression");
          const fn = new Function(`return (${params.expression})`);
          return fn();
        }
      });
    }
  }
  return client;
}
var CONSOLE_LEVELS = [
  ["debug", "debug"],
  ["log", "info"],
  ["info", "info"],
  ["warn", "warn"],
  ["error", "error"]
];
var MAX_CONSOLE_LENGTH = 2048;
function formatConsoleArg(arg) {
  var _a;
  if (typeof arg === "string") return arg;
  if (arg instanceof Error) return arg.stack || `${arg.name}: ${arg.message}`;
  if (typeof arg === "undefined") return "undefined";
  try {
    return (_a = JSON.stringify(arg)) != null ? _a : String(arg);
  } catch (e) {
    return String(arg);
  }
}
function hookConsole(client) {
  const wrapped = [];
  for (const [method, level] of CONSOLE_LEVELS) {
    const original = console[method];
    if (typeof original !== "function") continue;
    const wrapper = function(...args) {
      try {
        const text = args.slice(0, 8).map(formatConsoleArg).filter(Boolean).join(" ");
        if (text) {
          client.log(level, text.slice(0, MAX_CONSOLE_LENGTH), { category: "console" });
        }
      } catch (e) {
      }
      return original.apply(this, args);
    };
    console[method] = wrapper;
    wrapped.push([method, wrapper, original]);
  }
  client.cleanups.push(() => {
    for (const [method, wrapper, original] of wrapped) {
      if (console[method] === wrapper) console[method] = original;
    }
  });
}
function hookFetch(client) {
  if (typeof window.fetch !== "function") return;
  const original = window.fetch;
  const origFetch = original.bind(window);
  const wrappedFetch = (input, init) => __async(null, null, function* () {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/api/logs/ingest")) {
      return origFetch(input, init);
    }
    const method = ((init == null ? void 0 : init.method) || (typeof input !== "string" && !(input instanceof URL) ? input.method : "GET")).toUpperCase();
    const traceId = createTraceId();
    const headers = new Headers((init == null ? void 0 : init.headers) || (typeof input !== "string" && !(input instanceof URL) ? input.headers : void 0));
    if (!headers.has("x-trace-id")) {
      headers.set("x-trace-id", traceId);
    }
    const startedAt = Date.now();
    const reqHeaders = {};
    headers.forEach((v, k) => {
      reqHeaders[k] = v;
    });
    let reqBody = void 0;
    if (typeof (init == null ? void 0 : init.body) === "string") {
      reqBody = parseMaybeJson(init.body);
    }
    try {
      const res = yield origFetch(input, __spreadProps(__spreadValues({}, init), { headers }));
      const durationMs = Date.now() - startedAt;
      let resBody = void 0;
      try {
        const cloned = res.clone();
        const text = yield cloned.text();
        resBody = parseMaybeJson(text);
      } catch (e) {
      }
      const resHeaders = {};
      res.headers.forEach((v, k) => {
        resHeaders[k] = v;
      });
      client.logNetwork(
        {
          method,
          url,
          status: res.status,
          durationMs,
          requestHeaders: reqHeaders,
          requestBody: reqBody,
          responseHeaders: resHeaders,
          responseBody: resBody
        },
        headers.get("x-trace-id") || traceId
      );
      return res;
    } catch (err) {
      client.logNetwork(
        {
          method,
          url,
          durationMs: Date.now() - startedAt,
          requestHeaders: reqHeaders,
          requestBody: reqBody,
          error: err instanceof Error ? err.message : String(err)
        },
        headers.get("x-trace-id") || traceId
      );
      throw err;
    }
  });
  window.fetch = wrappedFetch;
  client.cleanups.push(() => {
    if (window.fetch === wrappedFetch) window.fetch = original;
  });
}
function hookXhr(client) {
  if (typeof XMLHttpRequest === "undefined") return;
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.open = function(method, url, ...rest) {
    this.__lb = {
      method: method.toUpperCase(),
      url: String(url),
      traceId: createTraceId(),
      requestHeaders: {}
    };
    return origOpen.apply(this, [method, url, ...rest]);
  };
  XMLHttpRequest.prototype.setRequestHeader = function(name, value) {
    if (this.__lb) {
      this.__lb.requestHeaders[name.toLowerCase()] = value;
      if (name.toLowerCase() === "x-trace-id") {
        this.__lb.traceId = value;
      }
    }
    return origSetHeader.call(this, name, value);
  };
  XMLHttpRequest.prototype.send = function(body) {
    const meta = this.__lb;
    if (meta && !meta.url.includes("/api/logs/ingest")) {
      meta.startedAt = Date.now();
      meta.requestBody = typeof body === "string" ? parseMaybeJson(body) : void 0;
      if (!meta.requestHeaders["x-trace-id"]) {
        try {
          origSetHeader.call(this, "x-trace-id", meta.traceId);
          meta.requestHeaders["x-trace-id"] = meta.traceId;
        } catch (e) {
        }
      }
      this.addEventListener("loadend", () => {
        const durationMs = Date.now() - (meta.startedAt || Date.now());
        let resBody = void 0;
        try {
          if (this.responseType === "" || this.responseType === "text") {
            resBody = parseMaybeJson(String(this.responseText || ""));
          }
        } catch (e) {
        }
        client.logNetwork(
          {
            method: meta.method,
            url: meta.url,
            status: this.status,
            durationMs,
            requestHeaders: meta.requestHeaders,
            requestBody: meta.requestBody,
            responseBody: resBody,
            error: this.status === 0 ? "Network Error / Aborted" : void 0
          },
          meta.traceId
        );
      });
    }
    return origSend.call(this, body);
  };
  const xhr = XMLHttpRequest.prototype;
  const { open, send, setRequestHeader } = xhr;
  client.cleanups.push(() => {
    if (xhr.open === open) xhr.open = origOpen;
    if (xhr.send === send) xhr.send = origSend;
    if (xhr.setRequestHeader === setRequestHeader) xhr.setRequestHeader = origSetHeader;
  });
}
function createVueLogBridgePlugin(client) {
  return {
    install(app) {
      const prevHandler = app.config.errorHandler;
      app.config.errorHandler = (err, instance, info) => {
        client.logError(err, `Vue Error (${info})`);
        if (typeof prevHandler === "function") {
          prevHandler(err, instance, info);
        }
      };
      app.config.globalProperties.$logbridge = client;
    }
  };
}
export {
  LogBridgeClient,
  createId,
  createStandardSocketFactory,
  createTraceId,
  createVueLogBridgePlugin,
  formatArgsPreview,
  initWebLogBridge,
  safeSerialize
};
