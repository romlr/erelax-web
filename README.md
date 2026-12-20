# eRELAX Web

A local web dashboard for Vaillant eRELAX / vSMART thermostats. The web server runs on your computer, but the thermostat is accessed through Netatmo's cloud; an internet connection is required. Newer myVAILLANT/sensoAPP systems may not be compatible.

## Get started

You need Python 3.8 or newer, Git, and a modern browser. No Python packages are required. Alternatively, download and extract the project instead of using `git clone`.

```sh
git clone https://github.com/romlr/erelax-web.git
cd erelax-web
python3 server.py
```

1. Open [http://127.0.0.1:8765/setup](http://127.0.0.1:8765/setup) on the same computer.
2. Enter the email and password used in your Vaillant eRELAX/vSMART app, then select **Save**.
3. Select **Run test**. If all steps pass, open the **Dashboard**.

Keep the terminal running while using the app. Press **Ctrl+C** there to stop it; run `python3 server.py` again to restart. The server listens only on `127.0.0.1`; it is not intended for direct access from other devices or the internet.

The app normally uses built-in Vaillant app credentials, so a Netatmo developer account is not needed. A custom client may be refused by Netatmo. As an alternative to the Setup page, advanced users can copy `.env.example` to `.env` and edit it before starting the server; at startup, environment variables take precedence over `.env`. `PORT` changes the local port.

## Using the dashboard

- **Temperature:** `+` and `−` immediately request a 0.5°C adjustment, within 5–30°C, for two hours. **Return to schedule** ends a manual override.
- **Modes:** Away, Winter, Summer and Frost protection affect the whole home. Winter and End away resume the schedule; Summer is hot water only. Hot water boost is available only when the boiler reports its state.
- **Up to:** in schedule mode, this shows the next scheduled target-temperature change; in manual mode, it shows the reported override end time. A dash means no usable time is available, and some modes hide it. Times use the thermostat's reported time zone, or your computer's if unavailable. Overrides and system modes can affect actual heating.
- **Refresh:** request fresh thermostat status without changing heating settings. During command confirmation, wait for the current check to finish.
- **History:** choose a thermostat and period, including custom dates. The six-hour view uses raw samples (often around 10 minutes apart); longer periods use averages. Heating activity is calculated from reported boiler on/off time and may include hot water. Data availability and retention depend on Netatmo.

An accepted command is not proof that the thermostat applied it. The app checks fresh reported state and does not automatically retry writes.

## Programs and schedules

Selecting a thermostat or program only previews it. To change the active program, select it and choose **Activate this program**.

To edit a schedule:

1. Select the program and choose **Edit schedule**. Choose a day in the weekly overview.
2. Add, remove or change the day's start times and zones. To reuse a day, copy it, select a different day and paste; this replaces the destination day while preserving the other days.
3. Review the draft, then choose **Save schedule**. **Cancel editing** discards the draft.

A zone temperature applies wherever that zone is used throughout the week. Before a day's first change, the previous day's last zone continues. Editing a currently active program changes its live schedule. The app checks for changes made elsewhere before sending and checks reported state afterward. If the result is uncertain, reload and inspect the schedule before trying again.

Schedule writes use community-documented legacy Vaillant endpoints. Netatmo may refuse them for some devices or accounts, even when reading works.

## Troubleshooting and privacy

- **Login HTTP 403:** Netatmo or your network may block the request. If you entered custom client credentials, clear the Advanced fields on Setup and save; also check your VPN or network.
- **`invalid_grant`:** check the email and password in the Vaillant app.
- **No device:** check the thermostat is linked to that account and is an eRELAX/vSMART device using Netatmo.
- **429 / too many requests:** wait a few minutes before trying again.
- **Schedule command refused or unconfirmed:** check the message, reload the Program page and inspect the reported schedule before trying again.

The Setup page stores credentials in `.env`; tokens are cached in `.token.json`. Both are ignored by Git and contain secrets. The app writes them with owner-only permissions; if you create `.env` yourself, restrict its permissions (for example, `chmod 600 .env`). Never share these files, passwords, tokens or device identifiers. The dashboard's **Raw JSON** may contain identifying information.

## Development

Run the mocked tests from the project directory (Node.js 18+ is needed only for JavaScript tests):

```sh
python3 -m unittest -q test_override test_schedule
node --test test_override_ui.js test_history.js test_program.js test_setup.js
```

Tests mock Netatmo. Do not send live thermostat or schedule commands as tests. Restart the Python server after changing `server.py`; reload the browser after frontend changes.

## Ecosystem notes

The app uses Netatmo's `NAVaillant` device data and OAuth password login with Vaillant app parameters. Reads use `api/getthermostatsdata`, `api/homesdata` and `api/getmeasure`; controls use `api/setstate`, `api/sethomedata`, `syncapi/v1/setstate`, and the legacy `api/syncschedule` and `api/switchschedule`. Availability can change with Netatmo or the device.

Community references include [vaillant-netatmo-api](https://github.com/MislavMandaric/vaillant-netatmo-api), vaillant-netatmo-api-reloaded, pyvaillant and the Home Assistant `vaillant_vsmart` custom component.
