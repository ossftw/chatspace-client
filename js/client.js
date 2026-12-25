window.client = {};
client.normalizeHomeserver = (url) => {
	if (!url) return "https://matrix.org";
	var trimmed = String(url).trim().replace(/\/+$/, "");
	if (!/^https?:\/\//i.test(trimmed)) trimmed = "https://" + trimmed;
	try {
		var parsed = new URL(trimmed);
		return parsed.origin + parsed.pathname.replace(/\/+$/, "");
	} catch (error) {
		return "https://matrix.org";
	}
};
client.setHomeserver = (url) => {
	client.homeserver = client.normalizeHomeserver(url);
	client.uri = client.homeserver;
	localStorage.homeserver = client.homeserver;
	return client.homeserver;
};
var queryHomeserver = (() => {
	try { return new URLSearchParams(location.search).get("homeserver"); } catch (error) { return null; }
})();
client.setHomeserver(queryHomeserver || localStorage.homeserver || "https://matrix.org");
client.events = {};
client.on = (name, fun) => {
	if (!client.events[name]) client.events[name] = [];
	client.events[name].push([fun, false]);
};
client.addEventListener = client.on;
client.once = (name, fun) => {
	if (!client.events[name]) client.events[name] = [];
	client.events[name].push([fun, true]);
};
client.emit = (name, data) => {
	if (!client.events[name]) return;
	client.events[name].slice().forEach((ev) => {
		try { ev[0](data); } catch (error) { console.error("Matrix event handler error", name, error); }
		if (ev[1]) {
			var index = client.events[name].indexOf(ev);
			if (index !== -1) client.events[name].splice(index, 1);
		}
	});
};
client.off = (name, fun) => {
	if (!client.events[name]) return;
	client.events[name].filter(ev => ev[0] === fun).forEach(ev => {
		var index = client.events[name].indexOf(ev);
		if (index !== -1) client.events[name].splice(index, 1);
	});
};
client.token = localStorage.token || null;
client.id = localStorage.id || null;
client.name = localStorage.name || null;
client.running = false;
client.authenticated = false;
client.syncSince = null;
client.syncController = null;
client.syncPromise = null;
client.ready = Promise.resolve();
client.filterId = null;
client.rooms = new Map();
client.profiles = new Map();
client.roomHistory = {};
client.roomPrevBatch = {};
client.messageTokens = {};
client.seenEvents = new Set();
client.aliases = {};
client.customEvents = new Set(["cursor", "drawboard", "ebsprite"]);
client.pendingCustom = [];
client.sentRecently = new Set();
client.customTimer = null;
client.profileData = {};
client.notifData = null;
client.lastGuildJson = null;
client.lastChannelJson = null;
client.txn = 0;
client.ws = { close: () => client.stop(), readyState: 0 };
client.current = {ping: '...', status: 'Offline'};
client.status = (txt) => {
	var status = document.getElementById('bar-status');
	if (!status) return;
	client.current.status = txt;
	status.textContent = txt + ` (${client.current.ping}ms)`;
};
client.errorText = (error) => typeof error === "string" ? error : (error && ((error.status ? error.status + " " : "") + (error.message || JSON.stringify(error.matrix || error)))) || String(error);
client.showError = (label, error, save = true) => {
	var detail = client.errorText(error);
	var text = label + ": " + detail;
	console.error(text, error);
	if (save) {
		try { sessionStorage.setItem("matrix-error", text); } catch (e) {}
	}
	var el = document.getElementById("matrix-debug");
	if (!el) {
		el = document.createElement("div");
		el.id = "matrix-debug";
		el.style.cssText = "position:fixed;left:8px;bottom:8px;z-index:99999;max-width:90vw;max-height:40vh;overflow:auto;padding:10px;background:#201010;color:#ffd0d0;border:1px solid #a44;font:12px monospace;white-space:pre-wrap;user-select:text;box-shadow:0 2px 10px #000";
		var close = document.createElement("button");
		close.type = "button";
		close.textContent = "x";
		close.style.cssText = "float:right;margin-left:12px;background:transparent;color:#ffd0d0;border:0;cursor:pointer";
		close.onclick = () => { el.remove(); try { sessionStorage.removeItem("matrix-error"); } catch (e) {} };
		var again = document.createElement("button");
		again.type = "button";
		again.textContent = "Log in again";
		again.style.cssText = "display:block;margin-top:8px;background:#402020;color:#ffd0d0;border:1px solid #a44;cursor:pointer";
		again.onclick = () => {
			delete localStorage.token;
			delete localStorage.id;
			delete localStorage.name;
			try { sessionStorage.removeItem("matrix-error"); } catch (e) {}
			window.location.assign("/login/#" + encodeURIComponent(location.href.substr(location.origin.length)));
		};
		var body = document.createElement("div");
		body.id = "matrix-debug-text";
		el.append(close, body, again);
		(document.body || document.documentElement).append(el);
	}
	el.querySelector("#matrix-debug-text").textContent = text;
};
client.connected = () => client.running && client.authenticated;
client.api = async (path, opts = {}) => {
	var method = opts.method || "GET";
	var body = opts.body;
	var raw = !!opts.raw;
	var headers = {};
	var token = opts.token !== undefined ? opts.token : client.token;
	if (token) headers.Authorization = `Bearer ${token}`;
	if (body !== undefined && !raw) headers["Content-Type"] = "application/json";
	if (opts.contentType) headers["Content-Type"] = opts.contentType;
	var call = (p) => fetch(client.homeserver + p, {
		method: method,
		headers: headers,
		body: body === undefined ? undefined : (raw ? body : JSON.stringify(body)),
		signal: opts.signal
	}).then(async (res) => {
		if (!res.ok) {
			var err = {};
			try { err = await res.json(); } catch (error) {}
			throw Object.assign(new Error(err.error || `Matrix ${res.status}`), {status: res.status, matrix: err});
		}
		if (res.status === 204) return {};
		return res.json();
	});
	try {
		return await call(path);
	} catch (error) {
		if (error.status === 404 && path.startsWith("/_matrix/client/v3/")) return call(path.replace("/_matrix/client/v3/", "/_matrix/client/r0/"));
		if (error.status === 404 && path.startsWith("/_matrix/media/v3/")) return call(path.replace("/_matrix/media/v3/", "/_matrix/media/r0/"));
		throw error;
	}
};
client.localpart = (id) => String(id || "").replace(/^@/, "").split(":")[0];
client.homeserverFromUserId = (id) => id && id.startsWith("@") && id.includes(":") ? "https://" + String(id).slice(1).split(":").slice(1).join(":") : null;
client.toUserId = (id) => {
	id = String(id || "").trim();
	if (id.startsWith("@") && id.includes(":")) return id;
	if (id.includes(":")) return "@" + id;
	return "@" + id + ":" + client.serverName();
};
client.serverName = () => String(client.id || "").split(":").slice(1).join(":") || client.localpart(client.homeserver.replace(/^https?:\/\//, ""));
client.mxcUrl = (mxc) => mxc && mxc.startsWith("mxc://") ? `${client.homeserver}/_matrix/media/v3/download/${mxc.slice(6)}` : mxc;
client.eventIdToNum = (eventId) => {
	var h = 2166136261;
	for (var i = 0; i < String(eventId).length; i++) {
		h ^= String(eventId).charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return (h >>> 0) % 900000000 + 100000000;
};
client.colorFor = (id) => `hsl(${client.eventIdToNum(id) % 360}, 65%, 65%)`;
client.userObj = async (userId) => {
	var u = client.profiles.get(userId);
	if (!u) {
		var nickname = client.localpart(userId);
		u = {username: client.localpart(userId), nickname: nickname, color: client.colorFor(userId), color2: null};
		client.profiles.set(userId, u);
		client.api(`/_matrix/client/v3/profile/${encodeURIComponent(userId)}`).then(profile => {
			if (profile && profile.displayname) u.nickname = profile.displayname;
		}).catch(() => {});
	}
	var out = {id: userId, username: u.username, nickname: u.nickname, color: u.color, color2: u.color2};
	if (userId === client.id) {
		if (client.profileData.color) out.color = client.profileData.color;
		if (client.profileData.color2) out.color2 = client.profileData.color2;
	}
	return out;
};
client.loadAccountData = async () => {
	client.profileData = {};
	client.notifData = null;
	try {
		var profile = await client.api(`/_matrix/client/v3/user/${encodeURIComponent(client.id)}/account_data/chatspace.profile`);
		if (profile && typeof profile === "object") client.profileData = profile;
	} catch (error) {}
	try {
		var notif = await client.api(`/_matrix/client/v3/user/${encodeURIComponent(client.id)}/account_data/chatspace.notif`);
		if (notif && typeof notif === "object" && Object.keys(notif).length) client.notifData = notif;
	} catch (error) {}
};
client.saveAccountData = async (type, content) => {
	await client.api(`/_matrix/client/v3/user/${encodeURIComponent(client.id)}/account_data/${type}`, {method: "PUT", body: content});
};
client.createFilter = async () => {
	try {
		var res = await client.api(`/_matrix/client/v3/user/${encodeURIComponent(client.id)}/filter`, {
			method: "POST",
			body: {
				room: {
					state: {types: ["m.room.create", "m.room.name", "m.room.canonical_alias", "m.room.member", "m.room.power_levels", "m.room.join_rules", "m.space.child", "m.space.parent"]},
					timeline: {types: ["m.room.message", "m.room.member", "m.room.name", "m.room.power_levels", "m.room.join_rules", "m.space.child", "m.space.parent", "chatspace.custom"], limit: 50},
					ephemeral: {types: []}
				},
				account_data: {types: ["chatspace.profile", "chatspace.notif"]}
			}
		});
		client.filterId = res.filter_id || null;
	} catch (error) {
		client.filterId = null;
	}
};
client.applyStateEvent = (roomId, ev, info) => {
	if (!ev || !ev.type || !info) return;
	var c = ev.content || {};
	if (ev.type === "m.room.create") info.space = c.type === "m.space";
	else if (ev.type === "m.room.name" || ev.type === "m.room.canonical_alias") info.name = c.name || c.alias || info.name;
	else if (ev.type === "m.space.child") {
		if (ev.state_key && c.empty !== true) info.children.add(ev.state_key);
		else if (ev.state_key) info.children.delete(ev.state_key);
	} else if (ev.type === "m.space.parent") {
		if (ev.state_key) info.parent = ev.state_key;
	} else if (ev.type === "m.room.member") {
		if (c.membership === "join") info.members.add(ev.state_key);
		else info.members.delete(ev.state_key);
	} else if (ev.type === "m.room.power_levels") {
		info.power = c.users && c.users[client.id] !== undefined ? c.users[client.id] : (c.users_default || 0);
	} else if (ev.type === "m.room.join_rules") info.joinRule = c.join_rule || "invite";
};
client.getRoomInfo = (roomId) => {
	var info = client.rooms.get(roomId);
	if (!info) {
		info = {id: roomId, name: roomId, space: false, parent: null, children: new Set(), members: new Set(), power: 0, joinRule: "invite"};
		client.rooms.set(roomId, info);
	}
	return info;
};
client.rankName = (power) => power >= 100 ? "owner" : (power >= 50 ? "admin" : "user");
client.rankTuple = (power) => power >= 100 ? ["owner", 2] : (power >= 50 ? ["admin", 1] : ["user", 0]);
client.orphanRooms = () => [...client.rooms.values()].filter(r => !r.space && !r.parent);
client.guildList = () => {
	var guilds = [...client.rooms.values()].filter(r => r.space).map(r => ({
		id: r.id,
		name: r.name,
		users: r.members.size,
		online: r.members.size,
		rank: client.rankName(r.power)
	}));
	var orphans = client.orphanRooms();
	if (orphans.length) guilds.push({
		id: "__rooms__",
		name: "Rooms",
		users: orphans.reduce((sum, r) => sum + r.members.size, 0),
		rank: "user"
	});
	return guilds;
};
client.channelList = (guildId) => {
	var rooms = guildId === "__rooms__" ? client.orphanRooms() : [...client.rooms.values()].filter(r => !r.space && r.parent === guildId);
	return rooms.map(r => ({id: r.id, name: r.name, users: r.members.size}));
};
client.emitGuildList = (force) => {
	var guilds = client.guildList();
	var json = JSON.stringify(guilds);
	if (!force && json === client.lastGuildJson) return;
	client.lastGuildJson = json;
	client.emit("guild", {m: "guild", type: "list", guilds: guilds});
};
client.emitChannelList = (guildId, force) => {
	var channels = client.channelList(guildId);
	var json = String(guildId) + JSON.stringify(channels);
	if (!force && json === client.lastChannelJson) return;
	client.lastChannelJson = json;
	client.emit("guild", {m: "guild", type: "channels", channels: channels});
};
client.toChatMessage = async (ev) => {
	var user = await client.userObj(ev.sender);
	var body = ev.content && ev.content.body !== undefined ? String(ev.content.body) : "";
	if (ev.content && ev.content.url && ev.content.msgtype && ev.content.msgtype !== "m.text") body += " " + client.mxcUrl(ev.content.url);
	return {id: client.eventIdToNum(ev.event_id), time: ev.origin_server_ts || Date.now(), user: user, message: body, event_id: ev.event_id};
};
client.trackEvent = (ev) => {
	if (client.seenEvents.has(ev.event_id)) return false;
	client.seenEvents.add(ev.event_id);
	if (client.seenEvents.size > 5000) client.seenEvents.delete(client.seenEvents.values().next().value);
	if (ev.type === "m.room.message") {
		if (!client.roomHistory[ev.room_id]) client.roomHistory[ev.room_id] = [];
		client.roomHistory[ev.room_id].push(ev);
		if (client.roomHistory[ev.room_id].length > 100) client.roomHistory[ev.room_id].shift();
	}
	return true;
};
	client.fetchMessages = async (roomId, from, limit = 100) => {
		var params = `?dir=b&limit=${limit}` + (from ? `&from=${encodeURIComponent(from)}` : "");
	var res = await client.api(`/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/messages${params}`);
	var events = (res.chunk || []).slice().reverse();
	return {events: events, end: res.end || null};
};
client.dispatchTimelineEvent = async (ev, firstSync) => {
	if (!ev || !ev.event_id) return;
	var roomId = ev.room_id;
	if (ev.type === "chatspace.custom") {
		if (!client.trackEvent(ev)) return;
		var name = (ev.content && (ev.content.event || (ev.content.data && ev.content.data.m))) || "";
		if (roomId === client.channel && client.customEvents.has(name)) {
			client.emit("custom", {m: "custom", channel: roomId, user: ev.sender, data: (ev.content && ev.content.data) || ev.content});
		}
		return;
	}
	if (ev.type === "m.room.message") {
		if (!client.trackEvent(ev)) return;
		if (firstSync) return;
		if (ev.sender === client.id && ev.content && client.sentRecently.has(ev.content.body)) return;
		var message = await client.toChatMessage(ev);
		if (roomId === client.channel) {
			client.emit("chat", Object.assign({m: "chat", channel: roomId}, message));
		} else if (localStorage.globalNotifs && ev.sender !== client.id) {
			var info = client.rooms.get(roomId);
			var guildId = info && info.parent ? info.parent : "dms";
			var guildName = guildId === "dms" ? "DMs" : (client.rooms.get(guildId) ? client.rooms.get(guildId).name : guildId);
			client.emit("notif", {
				m: "notif",
				guild: {id: guildId, name: guildName},
				channel: {id: roomId, name: info ? info.name : roomId},
				message: message
			});
		}
		return;
	}
};
client.processSync = async (data, firstSync) => {
	(data.account_data && data.account_data.events || []).forEach(ev => {
		if (ev.type === "chatspace.profile") client.profileData = ev.content || {};
		if (ev.type === "chatspace.notif") client.notifData = ev.content && Object.keys(ev.content).length ? ev.content : null;
	});
	var joined = (data.rooms && data.rooms.join) || {};
	await Promise.all(Object.entries(joined).map(async ([roomId, room]) => {
		var info = client.getRoomInfo(roomId);
		(room.state && room.state.events || []).forEach(ev => client.applyStateEvent(roomId, ev, info));
		if (room.timeline && room.timeline.prev_batch) client.roomPrevBatch[roomId] = room.timeline.prev_batch;
		var timeline = (room.timeline && room.timeline.events) || [];
		timeline.forEach(ev => client.applyStateEvent(roomId, ev, info));
		await Promise.all(timeline.map(ev => client.dispatchTimelineEvent(ev, firstSync)));
	}));
	[...client.rooms.values()].forEach(r => r.children.forEach(childId => {
		var child = client.rooms.get(childId);
		if (child && !child.parent) child.parent = r.id;
	}));
	client.emitGuildList(false);
	if (client.guild) client.emitChannelList(client.guild, false);
};
client.startSync = () => {
	if (client.syncPromise) return client.syncPromise;
	return client.syncPromise = new Promise((resolve) => {
		var first = true;
		var failures = 0;
		var controller = new AbortController();
		client.syncController = controller;
		var run = async () => {
			while (client.running && client.authenticated && !controller.signal.aborted) {
				try {
					var qs = `?timeout=${first ? 0 : 3000}`;
					if (client.syncSince) qs += `&since=${encodeURIComponent(client.syncSince)}`;
					if (client.filterId) qs += `&filter=${encodeURIComponent(client.filterId)}`;
					var data = await client.api(`/_matrix/client/v3/sync${qs}`, {signal: controller.signal});
					client.syncSince = data.next_batch || client.syncSince;
					failures = 0;
					await client.processSync(data, first);
					if (first) {
						first = false;
						if (client._readyResolve) { client._readyResolve(); client._readyResolve = null; }
						resolve();
					}
				} catch (error) {
					if (!client.running || controller.signal.aborted) {
						if (client._readyResolve) { client._readyResolve(); client._readyResolve = null; }
						resolve();
						break;
					}
					if (error.status === 401 || error.status === 403) {
						console.error("Matrix sync unauthorized", error);
						try {
							await client.api("/_matrix/client/v3/account/whoami", {signal: controller.signal});
							failures++;
							if (first && failures >= 3) {
								first = false;
								if (client._readyResolve) { client._readyResolve(); client._readyResolve = null; }
								resolve();
							}
							await new Promise(r => setTimeout(r, Math.min(500 * failures, 4000)));
							continue;
						} catch (whoamiError) {
							if (controller.signal.aborted) { if (client._readyResolve) { client._readyResolve(); client._readyResolve = null; } resolve(); break; }
							if (whoamiError.status !== 401 && whoamiError.status !== 403) {
								failures++;
								if (first && failures >= 3) {
									first = false;
									if (client._readyResolve) { client._readyResolve(); client._readyResolve = null; }
									resolve();
								}
								await new Promise(r => setTimeout(r, Math.min(500 * failures, 4000)));
								continue;
							}
						}
						client.token = null;
						client.id = null;
						client.name = null;
						client.authenticated = false;
						delete localStorage.token;
						delete localStorage.id;
						delete localStorage.name;
						client.loginFailed("token", error);
						if (client._readyResolve) { client._readyResolve(); client._readyResolve = null; }
						resolve();
						break;
					}
					failures++;
					if (error instanceof TypeError) console.warn("Matrix sync connection dropped, retrying", error.message);
					else console.error("Matrix sync error", error);
					if (first && failures >= 3) {
						first = false;
						if (client._readyResolve) { client._readyResolve(); client._readyResolve = null; }
						resolve();
					}
					await new Promise(r => setTimeout(r, Math.min(500 * failures, 4000)));
				}
			}
		};
		run();
	});
};
client.finishLogin = async (data, type) => {
	client.token = data.access_token;
	client.id = data.user_id;
	client.name = client.localpart(data.user_id);
	var debugEl = document.getElementById("matrix-debug");
	if (debugEl) debugEl.remove();
	try { sessionStorage.removeItem("matrix-error"); } catch (e) {}
	localStorage.token = client.token;
	localStorage.id = client.id;
	localStorage.name = client.name;
	client.profiles.delete(client.id);
	client.authenticated = true;
	client.emit("login", {m: "login", login: true, token: client.token, name: client.name, id: client.id, type: type});
	client.startSync();
	client.loadAccountData().catch(() => {});
	client.createFilter().catch(() => {});
};
client.loginFailed = (type, error) => {
	var detail = client.errorText(error || type);
	console.error("Matrix login failed", type, detail, location.pathname, new Error().stack);
	client.authenticated = false;
	if (client._readyResolve) { client._readyResolve(); client._readyResolve = null; }
	client.emit("login", {m: "login", login: false, type: type, error: detail});
};
client.handleLogin = async (msg) => {
	var type = msg.type;
	if (type === "token") {
		console.log("Matrix token login", msg.id, msg.token ? "token present" : "no token");
		if (!msg.token) return client.loginFailed("token", "no token in localStorage");
		var tokenHs = client.homeserverFromUserId(msg.id);
		if (tokenHs) client.setHomeserver(tokenHs);
		client.token = msg.token;
		client.id = msg.id || null;
		client.name = msg.name || null;
		var whoami;
		try {
			whoami = await client.api("/_matrix/client/v3/account/whoami");
		} catch (error) {
			if (error.status === 401 || error.status === 403) {
				client.token = null;
				client.id = null;
				client.name = null;
				client.authenticated = false;
				delete localStorage.token;
				delete localStorage.id;
				delete localStorage.name;
				client.loginFailed("token", error);
				return;
			}
			console.warn("Matrix whoami failed, using saved token", error);
			whoami = {user_id: client.id || msg.id || localStorage.id || null};
		}
		if (!whoami || !whoami.user_id) return client.loginFailed("token", "missing user id");
		await client.finishLogin({access_token: client.token, user_id: whoami.user_id}, "token");
		return;
	}
	if (type === "sso-token" || type === "sso-fragment") {
		var ssoHs = client.homeserverFromUserId(msg.user_id);
		if (ssoHs) client.setHomeserver(ssoHs);
		else if (msg.homeserver) client.setHomeserver(msg.homeserver);
		var ssoData;
		try {
			if (type === "sso-token") {
				ssoData = await client.api("/_matrix/client/v3/login", {
					method: "POST",
					token: null,
					body: {type: "m.login.token", token: msg.token, initial_device_display_name: "Chat Space Web"}
				});
			} else {
				var ssoWhoami = await client.api("/_matrix/client/v3/account/whoami", {token: msg.token});
				ssoData = {access_token: msg.token, user_id: ssoWhoami.user_id};
			}
		} catch (error) {
			client.loginFailed("sso", error);
			return;
		}
		await client.finishLogin(ssoData, "sso");
		return;
	}
	if (type === "pass") {
		var userName = String(msg.name || "").trim();
		var passHs = client.homeserverFromUserId(userName);
		if (passHs) client.setHomeserver(passHs);
		var data = null;
		var passError = null;
		try {
			data = await client.api("/_matrix/client/v3/login", {
				method: "POST",
				token: null,
				body: {
					type: "m.login.password",
					identifier: {type: "m.id.user", user: userName},
					password: msg.pass,
					initial_device_display_name: "Chat Space Web"
				}
			});
		} catch (error) {
			passError = error;
			var localpart = client.localpart(userName);
			if ((error.status === 401 || error.status === 403) && localpart !== userName) {
				try {
					data = await client.api("/_matrix/client/v3/login", {
						method: "POST",
						token: null,
						body: {
							type: "m.login.password",
							identifier: {type: "m.id.user", user: localpart},
							password: msg.pass,
							initial_device_display_name: "Chat Space Web"
						}
					});
				} catch (retryError) {
					passError = retryError;
				}
			}
		}
		if (!data) return client.loginFailed("pass", passError);
		await client.finishLogin(data, "pass");
		return;
	}
	if (type === "create") {
		var createName = String(msg.name || "").trim();
		var regHs = client.homeserverFromUserId(createName);
		if (regHs) client.setHomeserver(regHs);
		var regData;
		try {
			regData = await client.api("/_matrix/client/v3/register?kind=user", {
				method: "POST",
				token: null,
				body: {username: client.localpart(createName), password: msg.pass, initial_device_display_name: "Chat Space Web"}
			});
		} catch (error) {
			client.loginFailed("create", error);
			return;
		}
		await client.finishLogin(regData, "create");
		return;
	}
	if (type === "setname") {
		try {
			await client.api(`/_matrix/client/v3/profile/${encodeURIComponent(client.id)}/displayname`, {method: "PUT", body: {displayname: msg.name}});
			client.profiles.delete(client.id);
			client.emit("login", {m: "login", login: true, type: "setname"});
		} catch (error) {
			client.emit("login", {m: "login", login: false, type: "setname"});
		}
		return;
	}
	if (type === "setcolor" || type === "setcolor2" || type === "setbio") {
		try {
			if (type === "setcolor") client.profileData.color = msg.color === "none" ? null : msg.color;
			if (type === "setcolor2") client.profileData.color2 = msg.color === "none" ? null : msg.color;
			if (type === "setbio") client.profileData.bio = msg.bio;
			await client.saveAccountData("chatspace.profile", client.profileData);
			client.emit("login", {m: "login", login: true, type: type});
		} catch (error) {
			client.emit("login", {m: "login", login: false, type: type});
		}
		return;
	}
	if (type === "reset") {
		try {
			await client.api("/_matrix/client/v3/account/password", {method: "POST", body: {old_password: msg.old, new_password: msg["new"]}});
			client.emit("login", {m: "login", login: true, type: "reset"});
		} catch (error) {
			client.emit("login", {m: "login", login: false, type: "reset"});
		}
	}
};
client.resolveInvite = async (invite) => {
	if (!invite) return null;
	if (invite.startsWith("#")) {
		var res = await client.api(`/_matrix/client/v3/directory/room/${encodeURIComponent(invite)}`);
		return res.room_id || null;
	}
	if (invite.startsWith("!")) return invite;
	return null;
};
client.roomAlias = (roomId) => "#chatspace-" + client.eventIdToNum(roomId) + ":" + client.serverName();
client.ensureAlias = async (roomId) => {
	var alias = client.roomAlias(roomId);
	try {
		await client.api(`/_matrix/client/v3/directory/room/${encodeURIComponent(alias)}`, {method: "PUT", body: {room_id: roomId}});
		client.aliases[roomId] = alias;
		return alias;
	} catch (error) {
		return roomId;
	}
};
client.roomState = async (roomId) => {
	var events = await client.api(`/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/state`);
	var info = {id: roomId, name: roomId, space: false, parent: null, children: new Set(), members: new Set(), power: 0, joinRule: "invite", raw: events};
	var members = [];
	events.forEach(ev => {
		client.applyStateEvent(roomId, ev, info);
		if (ev.type === "m.room.member") members.push(ev);
	});
	return {info: info, members: members, raw: events};
};
client.handleGuild = async (msg) => {
	if (msg.type === "+custom") {
		if (msg.event) client.customEvents.add(msg.event);
		return;
	}
	if (msg.type === "setnotif") {
		if (!msg.sub) {
			client.notifData = null;
			await client.saveAccountData("chatspace.notif", {});
			return client.emit("guild", {m: "guild", type: "setnotif", notif: null});
		}
		if (!client.notifData) client.notifData = {guild: {default: 3, custom: {}}, dm: {default: 3, custom: {}}};
		if (!client.notifData.guild) client.notifData.guild = {default: 3, custom: {}};
		if (!client.notifData.dm) client.notifData.dm = {default: 3, custom: {}};
		if (msg.sub === "default") {
			client.notifData.guild.default = msg.guild;
			client.notifData.dm.default = msg.dm;
		} else {
			var section = client.notifData[msg.sub];
			Object.entries(msg.set || {}).forEach(([id, value]) => {
				if (value === -1) delete section.custom[id];
				else section.custom[id] = value;
			});
		}
		await client.saveAccountData("chatspace.notif", client.notifData);
		return client.emit("guild", {m: "guild", type: "setnotif", notif: client.notifData});
	}
	await client.ready;
	if (msg.type === "list") return client.emitGuildList(true);
	if (msg.type === "channels") return client.emitChannelList(msg.id || client.guild, true);
	if (msg.type === "new") {
		if (!msg.name) return;
		var space = await client.api("/_matrix/client/v3/createRoom", {
			method: "POST",
			body: {
				name: msg.name,
				preset: "private_chat",
				visibility: "private",
				creation_content: {type: "m.space"},
				initial_state: [{type: "m.room.history_visibility", state_key: "", content: {history_visibility: "shared"}}]
			}
		});
		client.lastGuildJson = null;
		await client.processSync({rooms: {join: {[space.room_id]: {state: {events: [
			{type: "m.room.create", state_key: "", content: {type: "m.space"}},
			{type: "m.room.name", state_key: "", content: {name: msg.name}},
			{type: "m.room.power_levels", state_key: "", content: {users: {[client.id]: 100}}}
		]}}}}}, true);
		return;
	}
	if (msg.type === "new-channel") {
		if (!msg.name || !msg.id) return;
		var room = await client.api("/_matrix/client/v3/createRoom", {
			method: "POST",
			body: {
				name: msg.name,
				preset: "private_chat",
				visibility: "private",
				initial_state: [
					{type: "m.space.parent", state_key: msg.id, content: {via: [client.serverName()]}},
					{type: "m.room.history_visibility", state_key: "", content: {history_visibility: "shared"}}
				]
			}
		});
		await client.api(`/_matrix/client/v3/rooms/${encodeURIComponent(msg.id)}/state/m.space.child/${encodeURIComponent(room.room_id)}`, {
			method: "PUT",
			body: {via: [client.serverName()]}
		});
		var info = client.getRoomInfo(msg.id);
		info.children.add(room.room_id);
		var child = client.getRoomInfo(room.room_id);
		child.name = msg.name;
		child.parent = msg.id;
		client.lastChannelJson = null;
		client.emitChannelList(msg.id, true);
		return;
	}
	if (msg.type === "delete" || msg.type === "leave") {
		var roomId = msg.id || client.guild;
		if (!roomId) return;
		if (roomId === "__rooms__") return;
		var state = await client.roomState(roomId);
		if (msg.type === "delete") {
			await Promise.all([...state.info.children].concat([...state.info.members]).filter(id => id && id.startsWith("!")).map(id =>
				client.api(`/_matrix/client/v3/rooms/${encodeURIComponent(id)}/leave`, {method: "POST", body: {}}).catch(() => {})
			));
		}
		await client.api(`/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/leave`, {method: "POST", body: {}}).catch(() => {});
		client.rooms.delete(roomId);
		client.lastGuildJson = null;
		client.emitGuildList(true);
		return;
	}
	if (msg.type === "invite") {
		var inviteCode = await client.ensureAlias(msg.id || client.guild);
		return client.emit("guild", {m: "guild", type: "invite", guild: msg.id || client.guild, invite: inviteCode});
	}
	if (msg.type === "getinv") {
		try {
			var invRoomId = await client.resolveInvite(msg.invite);
			if (!invRoomId) return client.emit("guild", {m: "guild", type: "getinv", invalid: true});
			var invState = await client.roomState(invRoomId);
			var count = [...invState.info.members].filter(id => id && id.startsWith("@")).length;
			return client.emit("guild", {m: "guild", type: "getinv", invalid: false, name: invState.info.name, online: count, users: count});
		} catch (error) {
			return client.emit("guild", {m: "guild", type: "getinv", invalid: true});
		}
	}
	if (msg.type === "join") {
		try {
			var joinRoomId = await client.resolveInvite(msg.invite) || (msg.invite && msg.invite.startsWith("!") ? msg.invite : null);
			if (!joinRoomId) return client.emit("guild", {m: "guild", type: "join", res: "invalid"});
			await client.api(`/_matrix/client/v3/join/${encodeURIComponent(joinRoomId)}`, {method: "POST", body: {via: [client.serverName()]}});
			var joinState = await client.roomState(joinRoomId);
			client.getRoomInfo(joinRoomId);
			client.lastGuildJson = null;
			client.emitGuildList(true);
			return client.emit("guild", {m: "guild", type: "join", res: "success", link: joinRoomId});
		} catch (error) {
			return client.emit("guild", {m: "guild", type: "join", res: "invalid"});
		}
	}
	if (msg.type === "info") {
		var guildId = msg.id || client.guild;
		if (!guildId || guildId === "__rooms__") return;
		var st = await client.roomState(guildId);
		var users = await Promise.all([...st.info.members].filter(id => id && id.startsWith("@")).map(async (id) => {
			var u = await client.userObj(id);
			var power = st.raw.find(ev => ev.type === "m.room.power_levels")?.content?.users?.[id] || 0;
			return Object.assign(u, {online: id === client.id, bot: false, rank: client.rankName(power)});
		}));
		var childIds = [...st.info.children];
		var channels = await Promise.all(childIds.map(async (id) => {
			var child = client.rooms.get(id);
			if (!child) {
				try {
					var childState = await client.roomState(id);
					child = childState.info;
				} catch (error) {
					child = {id: id, name: id, members: new Set(), joinRule: "invite"};
				}
			}
			return {
				id: id,
				name: child.name,
				access: child.joinRule === "public" ? "all" : [...child.members].filter(m => m && m.startsWith("@"))
			};
		}));
		var bans = st.raw.filter(ev => ev.type === "m.room.member" && ev.content.membership === "ban").map(ev => ev.state_key);
		var invites = st.raw.filter(ev => ev.type === "m.room.member" && ev.content.membership === "invite").map(ev => ({id: ev.state_key, user: ev.sender}));
		return client.emit("guild", {
			m: "guild",
			type: "info",
			guild: guildId,
			name: st.info.name,
			rank: client.rankTuple(st.info.power),
			users: users,
			channels: channels,
			bans: bans,
			invites: invites
		});
	}
	if (msg.type === "kick" || msg.type === "admin" || msg.type === "unban") {
		var target = msg.user;
		var gid = msg.id || client.guild;
		if (!target || !gid) return;
		if (msg.type === "kick") {
			var endpoint = msg.perm ? "ban" : "kick";
			await client.api(`/_matrix/client/v3/rooms/${encodeURIComponent(gid)}/${endpoint}`, {method: "POST", body: {user_id: target}});
		} else if (msg.type === "unban") {
			await client.api(`/_matrix/client/v3/rooms/${encodeURIComponent(gid)}/unban`, {method: "POST", body: {user_id: target}});
		} else {
			var pl = await client.api(`/_matrix/client/v3/rooms/${encodeURIComponent(gid)}/state/m.room.power_levels`);
			if (!pl.users) pl.users = {};
			pl.users[target] = msg.give ? 50 : 0;
			await client.api(`/_matrix/client/v3/rooms/${encodeURIComponent(gid)}/state/m.room.power_levels`, {method: "PUT", body: pl});
		}
		return;
	}
	if (msg.type === "delinv") {
		var delRoom = msg.id || client.guild;
		if (msg.invite && client.aliases[delRoom] === msg.invite) {
			await client.api(`/_matrix/client/v3/directory/room/${encodeURIComponent(msg.invite)}`, {method: "DELETE"}).catch(() => {});
			delete client.aliases[delRoom];
		}
		if (msg.all) {
			var alias = client.aliases[delRoom] || client.roomAlias(delRoom);
			await client.api(`/_matrix/client/v3/directory/room/${encodeURIComponent(alias)}`, {method: "DELETE"}).catch(() => {});
			delete client.aliases[delRoom];
		}
	}
};
client.handleChannel = async (msg) => {
	if (msg.type === "custom") {
		if (!msg.data || !client.channel) return;
		var name = msg.data.m || msg.data.event || "custom";
		client.pendingCustom.push({roomId: client.channel, data: msg.data, event: name});
		if (!client.customTimer) client.customTimer = setTimeout(client.flushCustom, 60);
		return;
	}
	if (msg.type === "send") {
		var roomId = msg.channel || client.channel;
		if (!roomId) return;
		var body = String(msg.message || "");
		client.txn++;
		var eventId = Date.now() + "-" + client.txn;
		var user = client.profiles.get(client.id) || {id: client.id, username: client.localpart(client.id), nickname: client.name || client.localpart(client.id), color: client.colorFor(client.id), color2: null};
		client.emit("chat", Object.assign({m: "chat", channel: roomId}, {
			id: client.eventIdToNum(eventId), time: Date.now(), user: user, message: body, event_id: eventId, local: true
		}));
		client.sentRecently.add(body);
		setTimeout(() => client.sentRecently.delete(body), 5000);
		await client.ready;
		await client.api(`/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/m.room.message/${encodeURIComponent(eventId)}`, {
			method: "PUT",
			body: {msgtype: "m.text", body: body}
		});
		return;
	}
	await client.ready;
	var roomId = msg.channel || client.channel;
	if (msg.type === "join") {
		if (!client.rooms.has(roomId)) {
			await client.api(`/_matrix/client/v3/join/${encodeURIComponent(roomId)}`, {method: "POST", body: {via: [client.serverName()]}}).catch(() => {});
			var st = await client.roomState(roomId).catch(() => null);
			if (st) Object.assign(client.getRoomInfo(roomId), {
				name: st.info.name,
				parent: st.info.parent,
				space: st.info.space,
				joinRule: st.info.joinRule,
				power: st.info.power
			});
		}
		var history = (client.roomHistory[roomId] || []).slice();
		if (history.length) {
			history.sort((a, b) => (a.origin_server_ts || 0) - (b.origin_server_ts || 0));
			client.messageTokens[roomId] = client.roomPrevBatch[roomId] || null;
		} else {
			var older = await client.fetchMessages(roomId, null).catch(() => ({events: [], end: null}));
			client.messageTokens[roomId] = older.end;
			var history = older.events;
		}
		var chat = await Promise.all(history.filter(ev => ev.type === "m.room.message").map(ev => client.toChatMessage(ev)));
		return client.emit("chats", {m: "chats", id: roomId, chat: chat, chats: false});
	}
	if (msg.type === "leave") {
		delete client.messageTokens[roomId];
		return;
	}
	if (msg.type === "get") {
		var token = client.messageTokens[roomId] || client.roomPrevBatch[roomId];
		if (!token) return client.emit("chats", {m: "chats", id: roomId, chat: [], chats: true});
		var page = await client.fetchMessages(roomId, token).catch(() => ({events: [], end: token}));
		client.messageTokens[roomId] = page.end;
		var olderChat = await Promise.all(page.events.filter(ev => ev.type === "m.room.message").map(ev => client.toChatMessage(ev)));
		return client.emit("chats", {m: "chats", id: roomId, chat: olderChat, chats: true});
	}
	if (msg.type === "delete") {
		await client.api(`/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/leave`, {method: "POST", body: {}}).catch(() => {});
		var parent = client.rooms.get(roomId)?.parent;
		if (parent) await client.api(`/_matrix/client/v3/rooms/${encodeURIComponent(parent)}/state/m.space.child/${encodeURIComponent(roomId)}`, {method: "PUT", body: {empty: true}}).catch(() => {});
		client.rooms.delete(roomId);
		client.lastChannelJson = null;
		return client.emitGuildList(true);
	}
	if (msg.type === "privtoggle") {
		await client.api(`/_matrix/client/v3/rooms/${encodeURIComponent(msg.channel)}/state/m.room.join_rules`, {
			method: "PUT",
			body: {join_rule: msg.toggle ? "invite" : "public"}
		});
		var info = client.getRoomInfo(msg.channel);
		info.joinRule = msg.toggle ? "invite" : "public";
		return;
	}
	if (msg.type === "privman") {
		var endpoint = msg.action === "del" ? "kick" : "invite";
		await client.api(`/_matrix/client/v3/rooms/${encodeURIComponent(msg.channel)}/${endpoint}`, {method: "POST", body: {user_id: msg.user}});
	}
};
client.flushCustom = async () => {
	client.customTimer = null;
	var pending = client.pendingCustom.splice(0, client.pendingCustom.length);
	await Promise.all(pending.map(async (item) => {
		client.txn++;
		try {
			await client.api(`/_matrix/client/v3/rooms/${encodeURIComponent(item.roomId)}/send/chatspace.custom/${Date.now()}-${client.txn}`, {
				method: "PUT",
				body: {event: item.event, data: item.data}
			});
		} catch (error) {}
	}));
	if (client.pendingCustom.length && !client.customTimer) client.customTimer = setTimeout(client.flushCustom, 60);
};
client.handleUser = async (msg) => {
	await client.ready;
	var id = msg.id || msg.username || msg.nickname;
	if (!id) return client.emit("user", {m: "user", invalid: true});
	var userId = client.toUserId(id);
	var u = await client.userObj(userId);
	var joined = [...client.rooms.values()].filter(r => r.members.has(userId));
	return client.emit("user", {
		m: "user",
		id: userId,
		username: u.username,
		nickname: u.nickname,
		color: u.color,
		color2: u.color2,
		bio: userId === client.id ? (client.profileData.bio || "") : "",
		online: joined.length > 0,
		guilds: client.guildList(),
		admin: false,
		bot: false
	});
};
client.handleFile = async (msg) => {
	if (msg.type !== "create") return;
	try {
		var input = document.getElementById("file-select");
		var file = input && [...input.files].find(f => f.name === msg.name && f.size === msg.size);
		if (!file) return client.emit("file", {m: "file", invalid: true});
		var res = await client.api(`/_matrix/media/v3/upload?filename=${encodeURIComponent(file.name)}`, {
			method: "POST",
			raw: true,
			body: file,
			contentType: file.type || "application/octet-stream"
		});
		var url = client.mxcUrl(res.content_uri);
		client.emit("file", {m: "file", id: url, data: [1], chunk: 1, done: true});
	} catch (error) {
		client.emit("file", {m: "file", invalid: true});
	}
};
client.handleAdmin = async (msg) => {
	var userId = msg.id || msg.username || msg.user;
	if (!userId) return;
	var full = client.toUserId(userId);
	try {
		if (msg.type === "ban" || msg.type === "bot") {
			var room = client.guild;
			if (!room || room === "__rooms__") return;
			if (msg.type === "ban") {
				await client.api(`/_matrix/client/v3/rooms/${encodeURIComponent(room)}/${msg.ban ? "ban" : "unban"}`, {method: "POST", body: {user_id: full}});
			} else {
				var pl = await client.api(`/_matrix/client/v3/rooms/${encodeURIComponent(room)}/state/m.room.power_levels`);
				if (!pl.users) pl.users = {};
				pl.users[full] = msg.bot ? 50 : 0;
				await client.api(`/_matrix/client/v3/rooms/${encodeURIComponent(room)}/state/m.room.power_levels`, {method: "PUT", body: pl});
			}
		} else if (msg.type === "reset") {
			await client.api(`/_matrix/client/v3/account/password`, {method: "POST", body: {new_password: msg.pass}});
		}
	} catch (error) {}
};
client.handle = async (msg) => {
	if (!msg || typeof msg !== "object") return;
	if (msg.m === "ping") {
		if (!client.authenticated || !client.token) return;
		try {
			await client.api("/_matrix/client/v3/account/whoami");
			client.emit("ping", {m: "ping", e: msg.e});
		} catch (error) {}
		return;
	}
	if (msg.m === "login") return client.handleLogin(msg);
	if (!client.authenticated) return;
	if (msg.m === "guild") return client.handleGuild(msg);
	if (msg.m === "channel") return client.handleChannel(msg);
	if (msg.m === "user") return client.handleUser(msg);
	if (msg.m === "file") return client.handleFile(msg);
	if (msg.m === "admin") return client.handleAdmin(msg);
};
client.start = () => {
	if (client.running) client.stop();
	client.running = true;
	client.reconnect = true;
	client.syncSince = null;
	client.syncPromise = null;
	client._readyResolve = null;
	client.ready = Promise.resolve();
	client.syncController = new AbortController();
	if (client.token && client.id) {
		client.authenticated = true;
		client.startSync();
	}
	setTimeout(() => client.emit("open", {m: "open"}), 0);
};
client.stop = () => {
	client.running = false;
	client.reconnect = false;
	client.authenticated = false;
	if (client.syncController) client.syncController.abort();
	client.syncPromise = null;
	if (client.customTimer) clearTimeout(client.customTimer);
	client.customTimer = null;
	client.pendingCustom = [];
	client.emit("close", {m: "close"});
};
client.send = (msg, raw) => {
	if (raw || !msg) return;
	Promise.resolve(client.handle(msg)).catch(error => console.error("Matrix command error", error, msg));
};
client.on('close', () => {
	if (!client.reconnect || client.waiting) return;
	client.waiting = true;
	setTimeout(() => {client.waiting = false; client.start()}, 1000)
});
client.reconnect = false;
client.on('open', () => client.status('Logging in...'));
client.on('login', () => {
	client.status('Connected');
	client.updatePing();
});
client.on('chats', () => client.status('In channel'));
client.on('close', () => client.status('Offline'));
client.ping = () => {
	return new Promise(r => {
		if (!client.authenticated || !client.token) return r("...");
		var pingSent = Date.now();
		var pingFunc = t => {
			if (t.e !== pingSent) return;
			client.off('ping', pingFunc);
			clearTimeout(pingTimeout);
			r(Math.floor(Date.now() - pingSent).toString());
		};
		var pingTimeout = setTimeout(() => {
			client.off('ping', pingFunc);
			r('>1000');
		}, 1000);
		client.on('ping', pingFunc);
		client.send({m: "ping", e: pingSent});
	})
};
client.updatePing = async () => {
	try {
		client.current.ping = await client.ping();
		client.status(client.current.status);
	} catch (error) {}
};
setInterval(() => client.updatePing(), 5000)
try {
	var savedError = sessionStorage.getItem("matrix-error");
	if (savedError) client.showError("Matrix error", savedError, false);
} catch (error) {}
