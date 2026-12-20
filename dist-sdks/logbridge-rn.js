// LogBridge Standalone SDK (Zero Dependencies — copy directly into your app project)
var __defProp = Object.defineProperty;
var __defProps = Object.defineProperties;
var __getOwnPropDescs = Object.getOwnPropertyDescriptors || function (obj) {
  var descriptors = Object.create(null);
  var keys = Object.getOwnPropertyNames(obj);
  if (Object.getOwnPropertySymbols) keys = keys.concat(Object.getOwnPropertySymbols(obj));
  for (var i = 0; i < keys.length; i++) {
    var descriptor = Object.getOwnPropertyDescriptor(obj, keys[i]);
    if (descriptor) descriptors[keys[i]] = descriptor;
  }
  return descriptors;
};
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

// packages/sdk-rn/src/index.ts
function getRootGlobal() {
  if (typeof global !== "undefined") return global;
  if (typeof window !== "undefined") return window;
  if (typeof globalThis !== "undefined") return globalThis;
  return {};
}
var MAX_JSON_PARSE_LENGTH = 2e5;
var MAX_TEXT_FALLBACK_LENGTH = 8e3;
function safeParseJsonOrText(raw) {
  const fullText = String(raw || "");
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
function getRNState(rootGlobal) {
  if (!rootGlobal.__logbridgeRNState) {
    rootGlobal.__logbridgeRNState = {
      client: null,
      clientId: void 0,
      hooksInstalled: {
        errors: false,
        fetch: false,
        xhr: false
      }
    };
  }
  return rootGlobal.__logbridgeRNState;
}
function initRNLogBridge(options) {
  const rootGlobal = getRootGlobal();
  const state = getRNState(rootGlobal);
  if (state.client) {
    try {
      state.client.destroy();
    } catch (e) {
    }
    state.client = null;
  }
  const resolvedClientId = options.clientId || (options.onPairingCode ? void 0 : state.clientId);
  const client = new LogBridgeClient(__spreadProps(__spreadValues({}, options), {
    clientId: resolvedClientId,
    platform: "rn",
    deviceName: options.deviceName || "React Native Device"
  }));
  if (!options.onPairingCode) state.clientId = client.clientId;
  state.client = client.options.enabled ? client : null;
  if (!client.options.enabled) {
    return client;
  }
  if (options.hookErrors !== false && !state.hooksInstalled.errors) {
    const errorUtils = rootGlobal.ErrorUtils;
    if (errorUtils && typeof errorUtils.getGlobalHandler === "function") {
      const prevHandler = errorUtils.getGlobalHandler();
      errorUtils.setGlobalHandler((err, isFatal) => {
        if (state.client && state.client.options.enabled) {
          state.client.logError(err, isFatal ? "RN Fatal Error" : "RN Global Error");
        }
        if (typeof prevHandler === "function") {
          prevHandler(err, isFatal);
        }
      });
      state.hooksInstalled.errors = true;
    }
  }
  if (options.hookNetwork !== false) {
    if (typeof rootGlobal.__lbInsideFetchSync !== "number") {
      rootGlobal.__lbInsideFetchSync = 0;
    }
    if (!state.hooksInstalled.fetch && typeof rootGlobal.fetch === "function") {
      const origFetch = rootGlobal.fetch.bind(rootGlobal);
      rootGlobal.fetch = (input, init) => {
        const activeClient = state.client;
        if (!activeClient || !activeClient.options.enabled) {
          return origFetch(input, init);
        }
        const url = typeof input === "string" ? input : input && input.url ? String(input.url) : String(input);
        if (url.indexOf("/api/logs/ingest") !== -1) {
          return origFetch(input, init);
        }
        const method = (init && init.method || input && input.method || "GET").toUpperCase();
        const traceId = createTraceId();
        let nextHeaders = init && init.headers || {};
        let resolvedTraceId = traceId;
        if (typeof Headers === "function") {
          const h = new Headers(init && init.headers);
          if (!h.has("x-trace-id")) {
            h.set("x-trace-id", traceId);
          } else {
            resolvedTraceId = h.get("x-trace-id") || traceId;
          }
          nextHeaders = h;
        } else if (nextHeaders && typeof nextHeaders === "object") {
          nextHeaders = __spreadValues({}, nextHeaders);
          if (!nextHeaders["x-trace-id"] && !nextHeaders["X-Trace-Id"]) {
            nextHeaders["x-trace-id"] = traceId;
          } else {
            resolvedTraceId = nextHeaders["x-trace-id"] || nextHeaders["X-Trace-Id"];
          }
        }
        const startedAt = Date.now();
        let fetchPromise;
        rootGlobal.__lbInsideFetchSync++;
        try {
          fetchPromise = origFetch(input, __spreadProps(__spreadValues({}, init || {}), { headers: nextHeaders }));
        } finally {
          rootGlobal.__lbInsideFetchSync--;
        }
        return fetchPromise.then(
          (res) => {
            const durationMs = Date.now() - startedAt;
            const report = (responseBody) => {
              const currentClient = state.client;
              if (currentClient && currentClient.options.enabled) {
                currentClient.logNetwork(
                  {
                    method,
                    url,
                    status: res.status,
                    durationMs,
                    requestBody: init && typeof init.body === "string" ? safeParseJsonOrText(init.body) : void 0,
                    responseBody
                  },
                  resolvedTraceId
                );
              }
              return res;
            };
            try {
              if (typeof res.clone === "function") {
                return res.clone().text().then((text) => report(safeParseJsonOrText(text))).catch(() => report(void 0));
              }
            } catch (e) {
            }
            return report(void 0);
          },
          (err) => {
            const currentClient = state.client;
            if (currentClient && currentClient.options.enabled) {
              currentClient.logNetwork(
                {
                  method,
                  url,
                  durationMs: Date.now() - startedAt,
                  error: err instanceof Error ? err.message : String(err)
                },
                resolvedTraceId
              );
            }
            throw err;
          }
        );
      };
      state.hooksInstalled.fetch = true;
    }
    const XHR = rootGlobal.XMLHttpRequest || (typeof XMLHttpRequest !== "undefined" ? XMLHttpRequest : null);
    if (!state.hooksInstalled.xhr && XHR && XHR.prototype) {
      const origOpen = XHR.prototype.open;
      const origSend = XHR.prototype.send;
      const origSetHeader = XHR.prototype.setRequestHeader;
      XHR.prototype.open = function(method, url, ...rest) {
        if (rootGlobal.__lbInsideFetchSync > 0 || !state.client || !state.client.options.enabled) {
          this.__lbSkip = true;
        } else {
          this.__lbSkip = false;
          this.__lb = {
            method: String(method || "GET").toUpperCase(),
            url: String(url),
            traceId: createTraceId(),
            requestHeaders: {}
          };
        }
        return origOpen.apply(this, [method, url, ...rest]);
      };
      XHR.prototype.setRequestHeader = function(name, value) {
        if (!this.__lbSkip && this.__lb) {
          const lower = String(name).toLowerCase();
          this.__lb.requestHeaders[lower] = String(value);
          if (lower === "x-trace-id") {
            this.__lb.traceId = String(value);
          }
        }
        return origSetHeader.call(this, name, value);
      };
      XHR.prototype.send = function(body) {
        const meta = this.__lbSkip ? void 0 : this.__lb;
        const handledByAxios = meta && rootGlobal.__lbAxiosTraces && typeof rootGlobal.__lbAxiosTraces.has === "function" ? rootGlobal.__lbAxiosTraces.has(meta.traceId) : false;
        if (meta && !handledByAxios && meta.url.indexOf("/api/logs/ingest") === -1) {
          meta.startedAt = Date.now();
          if (typeof body === "string") {
            meta.requestBody = safeParseJsonOrText(body);
          }
          if (!meta.requestHeaders["x-trace-id"]) {
            try {
              origSetHeader.call(this, "x-trace-id", meta.traceId);
              meta.requestHeaders["x-trace-id"] = meta.traceId;
            } catch (e) {
            }
          }
          let reported = false;
          const onDone = () => {
            if (reported) return;
            reported = true;
            const currentClient = state.client;
            if (!currentClient || !currentClient.options.enabled) return;
            const durationMs = Date.now() - (meta.startedAt || Date.now());
            let responseBody = void 0;
            try {
              if (!this.responseType || this.responseType === "text") {
                responseBody = safeParseJsonOrText(String(this.responseText || ""));
              }
            } catch (e) {
            }
            currentClient.logNetwork(
              {
                method: meta.method,
                url: meta.url,
                status: this.status,
                durationMs,
                requestHeaders: meta.requestHeaders,
                requestBody: meta.requestBody,
                responseBody,
                error: this.status === 0 ? "Network Error / Aborted" : void 0
              },
              meta.traceId
            );
          };
          if (typeof this.addEventListener === "function") {
            this.addEventListener("readystatechange", () => {
              if (this.readyState === 4) onDone();
            });
            this.addEventListener("loadend", onDone);
          } else {
            const prev = this.onreadystatechange;
            this.onreadystatechange = function(ev) {
              if (this.readyState === 4) onDone();
              if (typeof prev === "function") prev.call(this, ev);
            };
          }
        }
        return origSend.call(this, body);
      };
      state.hooksInstalled.xhr = true;
    }
  }
  if (options.registerBuiltins !== false) {
    client.registerMethod({
      name: "rn.getRuntimeInfo",
      group: "RN \u5185\u7F6E",
      description: "\u67E5\u770B\u5F53\u524D React Native \u8FD0\u884C\u65F6\u73AF\u5883\u4FE1\u606F\uFF08Hermes / DEV \u72B6\u6001\uFF09",
      sampleParams: {},
      handler: () => ({
        isHermes: Boolean(rootGlobal.HermesInternal),
        isDev: Boolean(rootGlobal.__DEV__),
        deviceName: client.options.deviceName,
        os: client.options.os || "unknown"
      })
    });
    if (options.asyncStorage) {
      const storage = options.asyncStorage;
      client.registerMethod({
        name: "rn.getStorageAll",
        group: "RN \u5185\u7F6E",
        description: "\u8BFB\u53D6 AsyncStorage \u5168\u90E8\u952E\u503C",
        sampleParams: {},
        handler: () => __async(null, null, function* () {
          const keys = yield storage.getAllKeys();
          const pairs = yield storage.multiGet(keys);
          const result = {};
          for (let i = 0; i < pairs.length; i++) {
            result[pairs[i][0]] = pairs[i][1];
          }
          return result;
        })
      });
      client.registerMethod({
        name: "rn.setStorage",
        group: "RN \u5185\u7F6E",
        description: "\u5199\u5165 AsyncStorage \u952E\u503C",
        sampleParams: { key: "debug_env", value: "staging" },
        handler: (params) => __async(null, null, function* () {
          if (!params || !params.key) throw new Error("Missing key");
          yield storage.setItem(params.key, String(params.value !== void 0 ? params.value : ""));
          return { ok: true };
        })
      });
      client.registerMethod({
        name: "rn.clearStorage",
        group: "RN \u5185\u7F6E",
        description: "\u6E05\u7A7A AsyncStorage",
        sampleParams: {},
        handler: () => __async(null, null, function* () {
          yield storage.clear();
          return { cleared: true };
        })
      });
    }
  }
  return client;
}
export {
  LogBridgeClient,
  createId,
  createStandardSocketFactory,
  createTraceId,
  formatArgsPreview,
  initRNLogBridge,
  safeSerialize
};
