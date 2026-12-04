from flask import Blueprint, request, jsonify, session
from models import db, User, Meeting, MeetingNote, Channel, Message
from utils.helpers import generate_meeting_code, generate_qr_code_base64
from utils.ai_notes import generate_meeting_summary
from datetime import datetime
import json

meeting_bp = Blueprint('meeting_bp', __name__)

@meeting_bp.route('/api/meetings/create', methods=['POST'])
def create_meeting():
    user_id = session.get('user_id')
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401
        
    data = request.json or {}
    title = data.get('title', 'Carryo Zoom Meeting').strip()
    channel_id = data.get('channel_id')
    passcode = data.get('passcode', '123456')
    
    code = generate_meeting_code()
    meeting = Meeting(
        meeting_code=code,
        title=title,
        host_id=user_id,
        channel_id=channel_id,
        passcode=passcode,
        is_active=True
    )
    db.session.add(meeting)
    db.session.commit()
    
    # If meeting was started in a channel, drop an invite card in the channel!
    if channel_id:
        host = User.query.get(user_id)
        invite_msg = Message(
            channel_id=channel_id,
            sender_id=user_id,
            content=f"🎥 **{host.display_name if host else 'Host'}** started an instant meeting: **{title}**\nMeeting ID: `{code}` | Passcode: `{passcode}`",
            message_type='meeting_invite'
        )
        db.session.add(invite_msg)
        db.session.commit()
        
    meeting_dict = meeting.to_dict()
    # Add QR code
    invite_url = f"{request.host_url}#meeting/{code}"
    meeting_dict['qr_code'] = generate_qr_code_base64(invite_url)
    meeting_dict['invite_url'] = invite_url
    
    return jsonify(meeting_dict), 201

@meeting_bp.route('/api/meetings/<meeting_code>', methods=['GET'])
def get_meeting(meeting_code):
    meeting = Meeting.query.filter_by(meeting_code=meeting_code).first()
    if not meeting:
        # Allow creating on the fly if valid format
        return jsonify({'error': 'Meeting not found'}), 404
        
    meeting_dict = meeting.to_dict()
    invite_url = f"{request.host_url}#meeting/{meeting_code}"
    meeting_dict['qr_code'] = generate_qr_code_base64(invite_url)
    meeting_dict['invite_url'] = invite_url
    return jsonify(meeting_dict)

@meeting_bp.route('/api/meetings/<meeting_code>/qr', methods=['GET'])
def get_meeting_qr(meeting_code):
    invite_url = f"{request.host_url}#meeting/{meeting_code}"
    qr_data = generate_qr_code_base64(invite_url)
    return jsonify({'meeting_code': meeting_code, 'invite_url': invite_url, 'qr_code': qr_data})

@meeting_bp.route('/api/notes', methods=['GET', 'POST'])
def handle_notes():
    if request.method == 'POST':
        data = request.json or {}
        meeting_id = data.get('meeting_id')
        channel_id = data.get('channel_id')
        title = data.get('title', 'Meeting Minutes').strip()
        content = data.get('content', '').strip()
        action_items = data.get('action_items', [])
        
        note = MeetingNote(
            meeting_id=meeting_id,
            channel_id=channel_id,
            title=title,
            content=content,
            action_items_json=json.dumps(action_items)
        )
        db.session.add(note)
        db.session.commit()
        return jsonify(note.to_dict()), 201
        
    # GET
    notes = MeetingNote.query.order_by(MeetingNote.created_at.desc()).limit(50).all()
    return jsonify([n.to_dict() for n in notes])

@meeting_bp.route('/api/notes/<int:note_id>', methods=['PUT', 'DELETE'])
def update_or_delete_note(note_id):
    note = MeetingNote.query.get_or_404(note_id)
    if request.method == 'DELETE':
        db.session.delete(note)
        db.session.commit()
        return jsonify({'success': True})
        
    data = request.json or {}
    if 'title' in data:
        note.title = data['title']
    if 'content' in data:
        note.content = data['content']
    if 'action_items' in data:
        note.action_items_json = json.dumps(data['action_items'])
    note.updated_at = datetime.utcnow()
    db.session.commit()
    return jsonify(note.to_dict())

@meeting_bp.route('/api/notes/generate-summary', methods=['POST'])
def ai_generate_summary():
    data = request.json or {}
    title = data.get('title', 'Team Review')
    notes_text = data.get('notes', '')
    messages = data.get('messages', [])
    participants = data.get('participants', [])
    
    summary_data = generate_meeting_summary(title, notes_text, messages, participants)
    return jsonify(summary_data)
