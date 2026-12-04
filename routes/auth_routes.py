from flask import Blueprint, request, jsonify, session
from models import db, User
from datetime import datetime

auth_bp = Blueprint('auth_bp', __name__)

@auth_bp.route('/api/users', methods=['GET'])
def get_users():
    users = User.query.order_by(User.display_name).all()
    return jsonify([u.to_dict() for u in users])

@auth_bp.route('/api/users/current', methods=['GET', 'POST'])
def current_user():
    if request.method == 'POST':
        data = request.json or {}
        user_id = data.get('user_id')
        user = User.query.get(user_id)
        if not user:
            return jsonify({'error': 'User not found'}), 404
        session['user_id'] = user.id
        return jsonify(user.to_dict())
    
    # GET
    user_id = session.get('user_id')
    if not user_id:
        # Default to first user (Alex) if session not set
        first_user = User.query.first()
        if first_user:
            session['user_id'] = first_user.id
            return jsonify(first_user.to_dict())
        return jsonify({'error': 'No users found'}), 404
        
    user = User.query.get(user_id)
    if not user:
        first_user = User.query.first()
        session['user_id'] = first_user.id
        return jsonify(first_user.to_dict())
        
    return jsonify(user.to_dict())

@auth_bp.route('/api/users/status', methods=['POST'])
def update_status():
    user_id = session.get('user_id')
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401
        
    user = User.query.get(user_id)
    if not user:
        return jsonify({'error': 'User not found'}), 404
        
    data = request.json or {}
    if 'status' in data:
        user.status = data['status']
    if 'custom_status' in data:
        user.custom_status = data['custom_status']
    user.last_seen = datetime.utcnow()
    db.session.commit()
    
    return jsonify(user.to_dict())

@auth_bp.route('/api/users/register', methods=['POST'])
def register_user():
    data = request.json or {}
    username = data.get('username', '').strip().lower()
    display_name = data.get('display_name', '').strip()
    
    if not username or not display_name:
        return jsonify({'error': 'Username and display name are required'}), 400
        
    existing = User.query.filter_by(username=username).first()
    if existing:
        return jsonify({'error': 'Username already exists'}), 400
        
    # Generate random pleasant avatar color
    colors = ['#0E71EB', '#107C41', '#D83B01', '#881798', '#E3008C', '#0078D4', '#2D7D9A']
    import random
    color = random.choice(colors)
    
    new_user = User(
        username=username,
        display_name=display_name,
        email=f"{username}@carryo.com",
        avatar_color=color,
        status='online'
    )
    db.session.add(new_user)
    db.session.commit()
    
    # Auto-add to default channels
    from models import Channel, ChannelMember
    for ch in Channel.query.all():
        db.session.add(ChannelMember(channel_id=ch.id, user_id=new_user.id))
    db.session.commit()
    
    session['user_id'] = new_user.id
    return jsonify(new_user.to_dict()), 201
