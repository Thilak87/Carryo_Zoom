from flask import Blueprint, request, jsonify, session
from models import db, User, Channel, ChannelMember, Message, Reaction
from utils.helpers import save_upload_file, allowed_file
from sqlalchemy import or_, and_
from datetime import datetime

chat_bp = Blueprint('chat_bp', __name__)

@chat_bp.route('/api/channels', methods=['GET', 'POST'])
def handle_channels():
    user_id = session.get('user_id')
    if request.method == 'POST':
        if not user_id:
            return jsonify({'error': 'Unauthorized'}), 401
            
        data = request.json or {}
        name = data.get('name', '').strip().lower().replace(' ', '-')
        topic = data.get('topic', '').strip()
        description = data.get('description', '').strip()
        is_private = bool(data.get('is_private', False))
        
        if not name:
            return jsonify({'error': 'Channel name is required'}), 400
            
        existing = Channel.query.filter_by(name=name).first()
        if existing:
            return jsonify({'error': f'Channel #{name} already exists'}), 400
            
        channel = Channel(
            name=name,
            topic=topic or 'Channel discussions',
            description=description,
            is_private=is_private,
            created_by=user_id
        )
        db.session.add(channel)
        db.session.commit()
        
        # Add creator as member
        db.session.add(ChannelMember(channel_id=channel.id, user_id=user_id))
        
        # If public, add all users
        if not is_private:
            for u in User.query.all():
                if u.id != user_id:
                    db.session.add(ChannelMember(channel_id=channel.id, user_id=u.id))
                    
        # Add welcome system message
        creator = User.query.get(user_id)
        welcome = Message(
            channel_id=channel.id,
            sender_id=user_id,
            content=f"🎉 **{creator.display_name if creator else 'User'}** created channel **#{name}**! {topic}",
            message_type='system'
        )
        db.session.add(welcome)
        db.session.commit()
        
        return jsonify(channel.to_dict()), 201
        
    # GET
    channels = Channel.query.order_by(Channel.name).all()
    return jsonify([c.to_dict(user_id) for c in channels])

@chat_bp.route('/api/channels/<int:channel_id>', methods=['GET'])
def get_channel(channel_id):
    channel = Channel.query.get_or_404(channel_id)
    return jsonify(channel.to_dict())

@chat_bp.route('/api/channels/<int:channel_id>/messages', methods=['GET'])
def get_channel_messages(channel_id):
    channel = Channel.query.get_or_404(channel_id)
    limit = request.args.get('limit', 100, type=int)
    messages = Message.query.filter_by(channel_id=channel_id)\
                            .order_by(Message.created_at.desc())\
                            .limit(limit).all()
    # Return chronologically
    return jsonify([m.to_dict() for m in reversed(messages)])

@chat_bp.route('/api/dms/<int:other_user_id>/messages', methods=['GET'])
def get_dm_messages(other_user_id):
    user_id = session.get('user_id')
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401
        
    limit = request.args.get('limit', 100, type=int)
    messages = Message.query.filter(
        Message.channel_id.is_(None),
        or_(
            and_(Message.sender_id == user_id, Message.recipient_id == other_user_id),
            and_(Message.sender_id == other_user_id, Message.recipient_id == user_id)
        )
    ).order_by(Message.created_at.desc()).limit(limit).all()
    
    return jsonify([m.to_dict() for m in reversed(messages)])

@chat_bp.route('/api/upload', methods=['POST'])
def upload_file():
    user_id = session.get('user_id')
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401
        
    if 'file' not in request.files:
        return jsonify({'error': 'No file part in request'}), 400
        
    file = request.files['file']
    if file.filename == '':
        return jsonify({'error': 'No selected file'}), 400
        
    if not allowed_file(file.filename):
        return jsonify({'error': 'File type not allowed'}), 400
        
    meta = save_upload_file(file)
    if not meta:
        return jsonify({'error': 'File save failed'}), 500
        
    return jsonify(meta)

@chat_bp.route('/api/messages/<int:message_id>/pin', methods=['POST'])
def toggle_pin(message_id):
    msg = Message.query.get_or_404(message_id)
    msg.is_pinned = not msg.is_pinned
    db.session.commit()
    return jsonify({'id': msg.id, 'is_pinned': msg.is_pinned})

@chat_bp.route('/api/messages/pinned', methods=['GET'])
def get_pinned_messages():
    channel_id = request.args.get('channel_id', type=int)
    other_user_id = request.args.get('other_user_id', type=int)
    current_user_id = session.get('user_id')
    
    query = Message.query.filter(Message.is_pinned == True, Message.is_deleted == False)
    if channel_id:
        query = query.filter_by(channel_id=channel_id)
    elif other_user_id and current_user_id:
        query = query.filter(
            Message.channel_id.is_(None),
            or_(
                and_(Message.sender_id == current_user_id, Message.recipient_id == other_user_id),
                and_(Message.sender_id == other_user_id, Message.recipient_id == current_user_id)
            )
        )
    else:
        return jsonify([])
        
    pinned = query.order_by(Message.created_at.desc()).all()
    return jsonify([m.to_dict() for m in pinned])

@chat_bp.route('/api/messages/<int:message_id>', methods=['DELETE'])
def delete_message(message_id):
    user_id = session.get('user_id')
    msg = Message.query.get_or_404(message_id)
    
    if msg.sender_id != user_id:
        return jsonify({'error': 'Cannot delete message sent by another user'}), 403
        
    msg.is_deleted = True
    msg.content = '[This message was deleted]'
    db.session.commit()
    return jsonify({'success': True, 'id': msg.id})

@chat_bp.route('/api/search', methods=['GET'])
def search_messages():
    q = request.args.get('q', '').strip()
    channel_id = request.args.get('channel_id', type=int)
    
    if not q:
        return jsonify([])
        
    query = Message.query.filter(
        Message.is_deleted == False,
        Message.content.ilike(f'%{q}%')
    )
    if channel_id:
        query = query.filter_by(channel_id=channel_id)
        
    results = query.order_by(Message.created_at.desc()).limit(30).all()
    return jsonify([m.to_dict() for m in results])
