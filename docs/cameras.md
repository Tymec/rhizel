# Connecting a camera

Rhizel shows still pictures from a camera on your network. It needs one address that answers with a single picture (JPEG, PNG, WebP or GIF). If the camera also has MJPEG video, you can [watch it live](#live-video). RTSP does not work. The Rhizel server opens the addresses, so the camera must be reachable from the server.

Add one from a room: **Add › Equipment**, kind **Camera**. Type the address, choose the login, press **Test picture**, then save.

The addresses below are examples: change the IP address and the names to yours. These recipes follow each project's documentation; they are not a list of tested hardware.

Any web server that offers the newest picture as a file works too, for example a computer that saves one every few minutes. Rhizel then shows when the picture was taken instead of "Now". For a timelapse the file must be renewed at least every 20 minutes. Give the address it ends up at: one that sends on from `http://` to `https://` is not followed.

## Home Assistant

Any camera that Home Assistant already shows.

- Address: `http://192.168.1.20:8123/api/camera_proxy/camera.tent`, where `camera.tent` is the camera's entity ID.
- Login: **Token**. In Home Assistant, open your profile, then **Security**, then **Long-lived access tokens**, and create one.

The token gives the same access as the Home Assistant user who made it, so consider a separate user for Rhizel.

## go2rtc with a USB camera

[go2rtc](https://github.com/AlexxIT/go2rtc) is a small program that can run on a separate computer, such as a Raspberry Pi with a USB camera. It also reads many network cameras; see its documentation for those.

1. Install FFmpeg (version 5.0 or newer) and download the go2rtc binary for your system from its releases page.
2. Create `go2rtc.yaml` next to the binary:

```yaml
api:
  username: rhizel
  password: choose-a-long-password
rtsp:
  listen: "127.0.0.1:8554"
streams:
  shelf: ffmpeg:device?video=0&video_size=1280x720#video=mjpeg
```

3. Start go2rtc.
4. In Rhizel use the address `http://192.168.1.30:1984/api/frame.jpeg?src=shelf`, login **Password**, with the name and password from the file.

For [live video](#live-video) use `http://192.168.1.30:1984/api/stream.mjpeg?src=shelf`.

go2rtc has no password unless you set one, so anyone on your network could watch. Some USB cameras give a black first picture after standing idle; the next one is usually fine.

## ESP32-CAM

A board whose program serves a still picture, such as the Arduino `CameraWebServer` example at `http://192.168.1.40/capture`. The last part of the address depends on the program on the board. Use the still address as the picture address, not the stream. The stream of that example, `http://192.168.1.40:81/stream`, goes under **Live video address**.

## Live video

Optional. Give the camera a **Live video address** too and its page gets **Watch live**. It plays until you tap **Stop** or leave the page, and nothing is recorded.

- The address must give MJPEG video over `http://` or `https://`. It often ends in `/stream` or `/video`. An `rtsp://` address does not work, but [go2rtc](#go2rtc-with-a-usb-camera) can turn RTSP into MJPEG.
- Press **Test live video** before you save.
- The camera's login is sent to the live address only when it has the same host name or IP address as the picture address. The port may differ.
- However many screens watch, the camera sends its video once. Some small boards can do one thing at a time: while the video plays, they may give no still pictures, so a timelapse picture can be missed.

## A camera that shows up by itself

If Rhizel is connected to an MQTT broker (see **External devices** in the [deployment guide](../deploy/README.md)), the computer a camera hangs on can announce it. **Add camera** then lists it under **Found on your network**: tap **Add**, type the login if it has one, press **Test picture** and save. Only the address travels over MQTT; the picture still comes straight from the camera.

It takes two retained messages, in Home Assistant's [MQTT discovery format for images](https://www.home-assistant.io/integrations/image.mqtt/): the address on a topic of your choice, and a description that names that topic.

1. In Rhizel, under **Settings › External devices**, add a login for the camera's computer with exactly these two prefixes: `homeassistant/image/tent` and `cameras/tent`. It shows the user name and, once, the password.
2. On that computer, install `mosquitto_pub` (the `mosquitto-clients` package on Debian and Raspberry Pi OS) and save this as `announce-camera.sh`, with the broker's address, the login and the camera's picture address:

```sh
#!/bin/sh
send() { mosquitto_pub -h 192.168.1.20 -u ext-tent-camera -P 'the-login-password' -q 1 -r -t "$1" -m "$2"; }
send cameras/tent/url 'http://192.168.1.60:1984/api/frame.jpeg?src=tent'
send homeassistant/image/tent/config '{"name": "Tent camera", "url_topic": "cameras/tent/url"}'
```

3. Keep the password in it to yourself with `chmod 700 announce-camera.sh`. Run it, and have it run at every start, for example with the line `@reboot sleep 30; sh /home/pi/announce-camera.sh` in `crontab -e`.

The broker keeps both messages. To take a camera off the list, run `mosquitto_pub` with the same login once for each of the two topics, with `-r -n` (an empty retained message).

What to know:

- Never put a user name or password in the address: such a camera is not listed. A login is never read from MQTT; you type it in Rhizel.
- Rhizel lists only addresses on your home network, and opens none of them until you press **Test picture**.
- A camera that is already connected is not listed, and the list holds at most 20.
- Home Assistant connected to the same broker may show the camera too, as an image.
- Entities that send the picture itself over MQTT (`image_topic`) or build the address with a template are not listed.

## Timelapse

A camera can keep one picture an hour. It is off until you turn it on for that camera.

- **When:** at the start of each hour while a light over what the camera sees is on, by the on and off times you gave that light. With several lights, while any of them is on. With no light on a schedule: 08:00 to 20:00.
- **How long:** every hour for 90 days. After that, one picture a day stays, the one nearest noon.
- **Missed pictures:** if the camera doesn't answer in the first 20 minutes of an hour, that hour has no picture. Rhizel doesn't send a notice.
- **Turning it off** or retiring the camera keeps the pictures. Deleting the camera deletes them. A picture saved as a photo stays.
- **Space:** pictures are at most 1280 pixels wide, very roughly 100 to 300 KB each. They are in backups, so backups grow with them.

After a restore a camera with a login takes no pictures until you type the login again.

## When there is no picture

- **Nothing answers:** check the camera has power and that the server can reach it. An address ending in `.local` often does not work from a server or container: use the camera's IP address, and give it a fixed one in your router.
- **The login is refused:** type it again. Rhizel does not retry a refused login by itself, so a camera does not lock you out.
- **A web page, not a picture:** you have the camera's web page, not its still picture address.
- **No live video, but pictures work:** press **Test live video** on the camera's connection to see why. Close other programs that watch the camera: many allow only one.

The login is stored on the server and never shown again. It is not in backups or exports, so type it again after a restore. The addresses are in both: if your camera takes a password inside the address (`?user=…&pwd=…`), anyone with a backup file can read it.
