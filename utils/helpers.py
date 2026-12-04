import os
import secrets
import io
import base64
from werkzeug.utils import secure_filename
import qrcode
from config import Config

def allowed_file(filename):
    if '.' not in filename:
        return False
    ext = filename.rsplit('.', 1)[1].lower()
    return ext in Config.ALLOWED_EXTENSIONS

def generate_meeting_code():
    """Generates Zoom-style 9-digit meeting code formatted as 123-456-789"""
    c1 = secrets.randbelow(900) + 100
    c2 = secrets.randbelow(900) + 100
    c3 = secrets.randbelow(900) + 100
    return f"{c1}-{c2}-{c3}"

def save_upload_file(file):
    """Saves uploaded file securely and returns metadata"""
    if not file or file.filename == '':
        return None
    
    orig_name = secure_filename(file.filename)
    if not orig_name:
        orig_name = 'attachment.bin'
        
    ext = orig_name.rsplit('.', 1)[1].lower() if '.' in orig_name else 'bin'
    unique_token = secrets.token_hex(6)
    unique_filename = f"{unique_token}_{orig_name}"
    filepath = os.path.join(Config.UPLOAD_FOLDER, unique_filename)
    
    file.save(filepath)
    file_size = os.path.getsize(filepath)
    
    return {
        'file_url': f'/static/uploads/{unique_filename}',
        'file_name': orig_name,
        'file_size': file_size,
        'is_image': ext in {'png', 'jpg', 'jpeg', 'gif', 'webp'},
        'is_audio': ext in {'mp3', 'wav', 'webm', 'ogg'}
    }

def generate_qr_code_base64(data_text):
    """Generates a QR code image as a data URI string for instant embedding"""
    qr = qrcode.QRCode(
        version=1,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=8,
        border=2,
    )
    qr.add_data(data_text)
    qr.make(fit=True)
    img = qr.make_image(fill_color="#0E71EB", back_color="white")
    
    buf = io.BytesIO()
    img.save(buf, format='PNG')
    buf.seek(0)
    img_b64 = base64.b64encode(buf.getvalue()).decode('utf-8')
    return f"data:image/png;base64,{img_b64}"
