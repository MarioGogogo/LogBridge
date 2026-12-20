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

// packages/sdk-uniapp/src/index.ts
function createUniSocketFactory(uniObj) {
  return (url) => {
    const task = uniObj.connectSocket({ url });
    return {
      send: (data) => task.send({ data }),
      close: () => task.close(),
      onOpen: (cb) => task.onOpen(() => cb()),
      onMessage: (cb) => task.onMessage((res) => {
        const text = typeof res.data === "string" ? res.data : String(res.data);
        cb(text);
      }),
      onClose: (cb) => task.onClose(() => cb()),
      onError: (cb) => task.onError((err) => cb(err))
    };
  };
}
function initUniAppLogBridge(options) {
  const uniObj = options.uniInstance || globalThis.uni;
  const sysInfo = (uniObj == null ? void 0 : uniObj.getSystemInfoSync) ? uniObj.getSystemInfoSync() : {};
  const deviceName = options.deviceName || [sysInfo.brand, sysInfo.model, sysInfo.uniPlatform || "UniApp"].filter(Boolean).join(" ") || "UniApp Device";
  const client = new LogBridgeClient(__spreadProps(__spreadValues({}, options), {
    platform: "uniapp",
    deviceName,
    os: sysInfo.system || sysInfo.platform,
    appVersion: sysInfo.appVersion,
    socketFactory: (uniObj == null ? void 0 : uniObj.connectSocket) ? createUniSocketFactory(uniObj) : void 0
  }));
  if (!client.options.enabled || !uniObj) {
    return client;
  }
  if (options.hookUniRequest !== false && typeof uniObj.addInterceptor === "function") {
    uniObj.addInterceptor("request", {
      invoke(args) {
        const traceId = createTraceId();
        args.header = args.header || {};
        if (!args.header["x-trace-id"]) {
          args.header["x-trace-id"] = traceId;
        }
        const startedAt = Date.now();
        const origSuccess = args.success;
        const origFail = args.fail;
        args.success = (res) => {
          client.logNetwork(
            {
              method: (args.method || "GET").toUpperCase(),
              url: args.url,
              status: res.statusCode,
              durationMs: Date.now() - startedAt,
              requestHeaders: args.header,
              requestBody: args.data,
              responseHeaders: res.header,
              responseBody: res.data
            },
            args.header["x-trace-id"]
          );
          if (typeof origSuccess === "function") origSuccess(res);
        };
        args.fail = (err) => {
          client.logNetwork(
            {
              method: (args.method || "GET").toUpperCase(),
              url: args.url,
              durationMs: Date.now() - startedAt,
              requestHeaders: args.header,
              requestBody: args.data,
              error: (err == null ? void 0 : err.errMsg) || String(err)
            },
            args.header["x-trace-id"]
          );
          if (typeof origFail === "function") origFail(err);
        };
      }
    });
  }
  if (options.registerBuiltins !== false) {
    client.registerMethod({
      name: "uni.getSystemInfo",
      group: "UniApp \u5185\u7F6E",
      description: "\u83B7\u53D6 uni.getSystemInfoSync \u8BBE\u5907\u4E0E\u8FD0\u884C\u73AF\u5883\u4FE1\u606F",
      sampleParams: {},
      handler: () => uniObj.getSystemInfoSync ? uniObj.getSystemInfoSync() : {}
    });
    client.registerMethod({
      name: "uni.getStorageAll",
      group: "UniApp \u5185\u7F6E",
      description: "\u8BFB\u53D6\u5168\u90E8 UniApp \u672C\u5730\u7F13\u5B58\u952E\u503C",
      sampleParams: {},
      handler: () => {
        if (!uniObj.getStorageInfoSync || !uniObj.getStorageSync) return {};
        const info = uniObj.getStorageInfoSync();
        const data = {};
        for (const key of info.keys || []) {
          data[key] = uniObj.getStorageSync(key);
        }
        return { info, data };
      }
    });
    client.registerMethod({
      name: "uni.setStorage",
      group: "UniApp \u5185\u7F6E",
      description: "\u5199\u5165 UniApp \u672C\u5730\u7F13\u5B58",
      sampleParams: { key: "token", value: "dev_token_123" },
      handler: (params) => {
        var _a;
        if (!(params == null ? void 0 : params.key)) throw new Error("Missing key");
        (_a = uniObj.setStorageSync) == null ? void 0 : _a.call(uniObj, params.key, params.value);
        return { ok: true, key: params.key };
      }
    });
    client.registerMethod({
      name: "uni.clearStorage",
      group: "UniApp \u5185\u7F6E",
      description: "\u6E05\u7A7A UniApp \u672C\u5730\u7F13\u5B58",
      sampleParams: {},
      handler: () => {
        var _a;
        (_a = uniObj.clearStorageSync) == null ? void 0 : _a.call(uniObj);
        return { cleared: true };
      }
    });
    client.registerMethod({
      name: "uni.getPages",
      group: "UniApp \u5185\u7F6E",
      description: "\u83B7\u53D6\u5F53\u524D UniApp \u9875\u9762\u8DEF\u7531\u6808\uFF08getCurrentPages\uFF09",
      sampleParams: {},
      handler: () => {
        const getPages = globalThis.getCurrentPages;
        if (typeof getPages !== "function") return { stack: [] };
        const pages = getPages();
        return {
          count: pages.length,
          stack: pages.map((p) => ({ route: p.route, options: p.options }))
        };
      }
    });
    client.registerMethod({
      name: "uni.navigateTo",
      group: "UniApp \u5185\u7F6E",
      description: "\u8FDC\u7A0B\u89E6\u53D1\u9875\u9762\u8DF3\u8F6C",
      sampleParams: { url: "/pages/index/index" },
      handler: (params) => {
        var _a;
        if (!(params == null ? void 0 : params.url)) throw new Error("Missing url");
        (_a = uniObj.navigateTo) == null ? void 0 : _a.call(uniObj, { url: params.url });
        return { navigatedTo: params.url };
      }
    });
  }
  return client;
}
export {
  LogBridgeClient,
  createId,
  createStandardSocketFactory,
  createTraceId,
  createUniSocketFactory,
  formatArgsPreview,
  initUniAppLogBridge,
  safeSerialize
};
