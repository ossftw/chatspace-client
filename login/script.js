const output = document.getElementById('output');
client.start();

const safeReturnTarget = (value) => {
	var target = typeof value === "string" ? value.trim() : "";
	if (!target) return "/servers/";
	if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target) || target.startsWith("//")) return "/servers/";
	if (!target.startsWith("/")) target = "/" + target;
	if (target === "/login" || target.startsWith("/login/") || target === "/login/index.html") return "/servers/";
	return target;
};
const returnTarget = () => {
	var saved = null;
	try { saved = sessionStorage.getItem("matrix-sso-return"); sessionStorage.removeItem("matrix-sso-return"); sessionStorage.removeItem("matrix-sso-pending"); } catch (e) {}
	if (saved) return safeReturnTarget(saved);
	return safeReturnTarget((location.hash && location.hash.length > 1 && !location.hash.includes("access_token") && !location.hash.includes("loginToken")) ? decodeURIComponent(location.hash.slice(1)) : '/');
};

document.getElementById('acc-create').onclick = () => {
	client.send({m: "login", type: "create", name: document.getElementById('acc-user').value.trim(), pass: document.getElementById('acc-pass').value});
}
document.getElementById('acc-login').onclick = () => {
	client.send({m: "login", type: "pass", name: document.getElementById('acc-user').value.trim(), pass: document.getElementById('acc-pass').value});
}

const redirectAfterLogin = () => {
	output.textContent = "Logged in, redirecting...";
	window.location.assign(returnTarget());
};

const startSSO = async () => {
	var user = document.getElementById('acc-user').value.trim();
	var hs = client.homeserverFromUserId(user);
	if (hs) client.setHomeserver(hs);
	try {
		sessionStorage.setItem("matrix-sso-return", (location.hash && !location.hash.includes("access_token") && !location.hash.includes("loginToken")) ? decodeURIComponent(location.hash.slice(1)) : "/");
		sessionStorage.setItem("matrix-sso-pending", "1");
	} catch (e) {}
	output.textContent = "Checking Single Sign-On...";
	try {
		var info = await client.api("/_matrix/client/v3/login", {method: "GET", token: null});
		var flow = (info.flows || []).find(f => f.type === "m.login.sso");
		if (!flow) {
			output.textContent = "This homeserver does not support Single Sign-On.";
			return;
		}
		var redirectUrl = location.origin + location.pathname + "?sso=1";
		var url = client.homeserver + "/_matrix/client/v3/login/sso/redirect?redirectUrl=" + encodeURIComponent(redirectUrl);
		if (flow.identity_providers && flow.identity_providers.length === 1) url += "&idp_id=" + encodeURIComponent(flow.identity_providers[0].id);
		window.location.assign(url);
	} catch (error) {
		output.textContent = "Single Sign-On unavailable: " + client.errorText(error);
	}
};
document.getElementById('acc-sso').onclick = startSSO;

client.on('login', msg => {
	if (msg.login) return redirectAfterLogin();
	if (msg.type === "create") {
		output.textContent = "Unable to create account: " + (msg.error || "registration may be closed");
	} else if (msg.type === "pass") {
		output.textContent = "Login failed: " + (msg.error || "Invalid login.");
	} else if (msg.type === "sso") {
		output.textContent = "Single Sign-On failed: " + (msg.error || "try again");
	} else if (msg.type === "token") {
		output.textContent = "Session login failed: " + (msg.error || "please log in again");
	}
});

var params = new URLSearchParams(location.search);
var hashParams = new URLSearchParams(location.hash.startsWith('#') ? location.hash.slice(1) : '');
var tokenMatch = location.href.match(/[?&#]loginToken=([^&#]+)/);
var loginToken = params.get("loginToken") || hashParams.get("loginToken") || (tokenMatch ? decodeURIComponent(tokenMatch[1]) : null);
var fragmentToken = hashParams.get("access_token");
var ssoCallback = params.get("sso") || (() => { try { return sessionStorage.getItem("matrix-sso-pending"); } catch (e) { return null; } })();
if (loginToken || fragmentToken || ssoCallback) console.log("Matrix SSO callback", location.href, loginToken ? "loginToken present" : "no loginToken", fragmentToken ? "access_token present" : "no access_token");
if (loginToken || fragmentToken) {
	history.replaceState(null, "", location.pathname);
	output.textContent = "Completing Single Sign-On...";
	client.send({m: "login", type: loginToken ? "sso-token" : "sso-fragment", token: loginToken || fragmentToken, user_id: hashParams.get("user_id"), homeserver: hashParams.get("home_server")});
} else if (ssoCallback) {
	history.replaceState(null, "", location.pathname);
	output.textContent = "Single Sign-On did not return a login token (" + location.href + "). Click Single Sign-On to try again.";
}
