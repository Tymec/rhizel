# Test fixtures

`phone.heic` mimics an iPhone portrait photo: a 640×480 HEVC image with a 90° rotation (`irot` box), so it displays as 480×640. Made with ImageMagick built with libheif and x265:

```sh
magick -size 640x480 gradient:red-blue -fill white -draw "rectangle 0,0 320,60" src.jpg
magick src.jpg -orient RightTop -quality 50 phone.heic
heif-info phone.heic   # transformations: angle (ccw): 270
```

The JPEG fixtures (EXIF orientation 6, GPS tags) are generated inside `photos.test.ts` with sharp.
