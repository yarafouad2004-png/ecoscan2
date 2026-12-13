"""Create a printable QR code: python make_qr.py https://your-site.vercel.app  (pip install qrcode[pil])"""
import sys, qrcode
url = sys.argv[1]; qrcode.make(url).save("ecoscan-qr.png"); print("Saved ecoscan-qr.png ->", url)
