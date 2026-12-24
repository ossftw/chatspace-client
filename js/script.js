client.start();
client.on('open', () => {
	client.send({m: "login", type: "token", name: localStorage.name, token: localStorage.token, id: localStorage.id})
})
client.on('login', msg => {
	if (!msg.login) return;
	document.getElementById('status').textContent = `Logged in as ${msg.name} [${msg.id}]`
})
