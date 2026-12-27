# Running Falcon

One package runs on Windows and Linux. It needs Node.js 22.16 or later, and nothing else has to be installed.

## Get the package

Either download **Falcon** under Artifacts on the page of a successful GitHub run (kept for 30 days), or build it in the repository, on either system:

```bash
npm ci
```
```bash
npm run package
```

That writes `release/Falcon.zip`.

## Windows

Extract the package and double-click `start-falcon.cmd`. Copy the setup code from the window, open `http://localhost:4000` and create the first SuperAdmin. Press Ctrl+C to stop Falcon, which also makes a safety copy.

To change a setting, copy `.env.example` to `.env` in the same folder and edit it. For example, `HOST=0.0.0.0` and `PORT=9090` let other computers on the network open Falcon at `http://computername:9090`. That needs `INSECURE_COOKIES=true`, and Windows asks whether to allow it through the firewall. Passwords then cross the network unencrypted.

For a new version, stop Falcon, extract the new package to a new folder, and move `data` and `.env` into it.

Falcon does not install itself as a Windows service. For something that must always be on, use the Linux server below.

## Moving between Windows and Linux

The data is the same on both. Stop Falcon with Ctrl+C, or with `systemctl stop`, then copy `falcon.db` across. Everything is in it, logins included.

## Linux server

People open `http://servername:9090`. This uses plain HTTP, so **passwords cross the network unencrypted**. Use it on an internal network only, and see "Moving to HTTPS" below.

The program is in `/opt/falcon` and is replaced at every release. The data is in `/var/lib/falcon` and is never replaced.

Node.js must be installed for everyone (`node --version`). A copy installed inside one person's home folder will not work.

### First installation

1. Extract the package and copy its `Falcon` folder to `/opt/falcon` on the server.
2. Let the Falcon user read it:

   ```bash
   sudo chmod -R a+rX /opt/falcon
   ```

3. Create the user Falcon runs as:

   ```bash
   sudo useradd --system --shell /usr/sbin/nologin falcon
   ```

4. Put the settings in place, and change `servername` in them to the real name:

   ```bash
   sudo install -m 600 /opt/falcon/deploy/falcon.env /etc/falcon.env
   ```
   ```bash
   sudo nano /etc/falcon.env
   ```

5. Install and start the service:

   ```bash
   sudo cp /opt/falcon/deploy/falcon.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now falcon
   ```

6. Find the setup code, open the address and create the first SuperAdmin:

   ```bash
   sudo journalctl -u falcon | grep -i "setup"
   ```

If the page does not open from another computer, the server's firewall probably has to allow port 9090.

**Bringing data you already have:** before step 5, create the folder and copy `falcon.db` into it, with the old Falcon stopped:

```bash
sudo install -d -o falcon -g falcon -m 700 /var/lib/falcon && sudo install -o falcon -g falcon -m 600 falcon.db /var/lib/falcon/
```

### A new version

1. Get the new package.
2. Stop Falcon. This also makes a safety copy:

   ```bash
   sudo systemctl stop falcon
   ```

3. Move the old program aside, so that you can go back:

   ```bash
   sudo rm -rf /opt/falcon.old && sudo mv /opt/falcon /opt/falcon.old
   ```

4. Copy the new `Falcon` folder to `/opt/falcon`, then start:

   ```bash
   sudo chmod -R a+rX /opt/falcon && sudo systemctl start falcon
   ```

Falcon updates the data file itself when it starts, after making a copy. To go back to the old program, also put back that copy, because an older Falcon may not understand newer data.

### When something is wrong

```bash
sudo systemctl status falcon
```
```bash
sudo journalctl -u falcon -n 50
```

The browser's developer tools show a message about the "Cross-Origin-Opener-Policy" header. It is harmless and goes away with HTTPS.

If no SuperAdmin can sign in, stop Falcon, run this, and start it again:

```bash
cd /opt/falcon && sudo -u falcon env DATA_DIR=/var/lib/falcon node apps/server/dist/reset-password.js USERNAME
```

### Moving to HTTPS

Get a certificate for the server's name and put nginx in front of Falcon. In `/etc/falcon.env`, set `HOST=127.0.0.1`, `PORT=4000` and `TRUST_PROXY=true`, remove `INSECURE_COOKIES`, and change `APP_URL` to start with `https`. In nginx, set `proxy_set_header Host $http_host;` and `proxy_set_header X-Forwarded-For $remote_addr;`. No data changes; people sign in again. This part has not been tested.
