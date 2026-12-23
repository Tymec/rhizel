# Connecting a camera

Rhizel shows still pictures from a camera on your network. It needs one address that answers with a single picture (JPEG, PNG, WebP or GIF). A video stream (RTSP, MJPEG) does not work. The Rhizel server opens the address, so the camera must be reachable from the server.

Add one from a room: **Add › Equipment**, kind **Camera**. Type the address, choose the login, press **Test picture**, then save.

The addresses below are examples: change the IP address and the names to yours. These recipes follow each project's documentation; they are not a list of tested hardware.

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

go2rtc has no password unless you set one, so anyone on your network could watch. Some USB cameras give a black first picture after standing idle; the next one is usually fine.

## ESP32-CAM

A board whose program serves a still picture, such as the Arduino `CameraWebServer` example at `http://192.168.1.40/capture`. The last part of the address depends on the program on the board. Use the still address, not the stream.

## When there is no picture

- **Nothing answers:** check the camera has power and that the server can reach it. An address ending in `.local` often does not work from a server or container: use the camera's IP address, and give it a fixed one in your router.
- **The login is refused:** type it again. Rhizel does not retry a refused login by itself, so a camera does not lock you out.
- **A web page, not a picture:** you have the camera's web page, not its still picture address.

The login is stored on the server and never shown again. It is not in backups or exports, so type it again after a restore. The address is in both: if your camera takes a password inside the address (`?user=…&pwd=…`), anyone with a backup file can read it.
