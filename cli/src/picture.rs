//! Pictures in the format asked for. The engine draws PNG; JPEG and WEBP are made from it here.

use anyhow::{Result, anyhow, bail};
use image::ImageFormat;
use std::io::Cursor;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Format {
    Png,
    Jpeg,
    Webp,
}

impl Format {
    /// The format a file name asks for, by its extension.
    pub fn of(name: &str) -> Result<Format> {
        let ext = name.rsplit_once('.').map(|(_, e)| e.to_lowercase()).unwrap_or_default();
        Format::named(&ext).ok_or_else(|| if ext.is_empty() { anyhow!("Give the file an extension: .png, .jpg, .webp, .svg or .pdf.") } else { anyhow!("Lemon exports PNG, JPEG, WEBP, SVG and PDF, not .{ext}.") })
    }

    pub fn named(name: &str) -> Option<Format> {
        match name {
            "png" => Some(Format::Png),
            "jpg" | "jpeg" => Some(Format::Jpeg),
            "webp" => Some(Format::Webp),
            _ => None,
        }
    }

    pub fn mime(self) -> &'static str {
        match self {
            Format::Png => "image/png",
            Format::Jpeg => "image/jpeg",
            Format::Webp => "image/webp",
        }
    }

    pub fn ext(self) -> &'static str {
        match self {
            Format::Png => "png",
            Format::Jpeg => "jpg",
            Format::Webp => "webp",
        }
    }
}

/// `png` in `format`. JPEG has no transparency: what is see-through comes out white.
pub fn convert(png: Vec<u8>, format: Format) -> Result<Vec<u8>> {
    if format == Format::Png {
        return Ok(png);
    }
    let img = image::load_from_memory_with_format(&png, ImageFormat::Png)?;
    let mut out = Cursor::new(Vec::new());
    match format {
        Format::Jpeg => {
            let mut rgb = image::RgbImage::new(img.width(), img.height());
            for (x, y, p) in img.to_rgba8().enumerate_pixels() {
                let a = p[3] as u32;
                let blend = |c: u8| ((c as u32 * a + 255 * (255 - a)) / 255) as u8;
                rgb.put_pixel(x, y, image::Rgb([blend(p[0]), blend(p[1]), blend(p[2])]));
            }
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 90).encode_image(&rgb)?;
        }
        Format::Webp => img.to_rgba8().write_to(&mut out, ImageFormat::WebP)?,
        Format::Png => bail!("unreachable"),
    }
    Ok(out.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_by_name() {
        assert_eq!(Format::of("a.PNG").unwrap(), Format::Png);
        assert_eq!(Format::of("dir/a.jpeg").unwrap(), Format::Jpeg);
        assert_eq!(Format::of("a.webp").unwrap(), Format::Webp);
        assert!(Format::of("a.pdf").is_err());
        assert!(Format::of("a").is_err());
    }

    #[test]
    fn converts() {
        let mut png = Cursor::new(Vec::new());
        image::RgbaImage::from_pixel(4, 3, image::Rgba([255, 0, 0, 128])).write_to(&mut png, ImageFormat::Png).unwrap();
        let png = png.into_inner();
        let jpg = convert(png.clone(), Format::Jpeg).unwrap();
        assert_eq!(&jpg[..2], &[0xFF, 0xD8]);
        let webp = convert(png, Format::Webp).unwrap();
        assert_eq!(&webp[8..12], b"WEBP");
    }
}
