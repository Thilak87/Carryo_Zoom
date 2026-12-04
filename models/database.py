from datetime import datetime
from flask_sqlalchemy import SQLAlchemy
import json

db = SQLAlchemy()

class User(db.Model):
    __tablename__ = 'users'
    
    id = db.Column(db.Integer, primary_key=True)
    username = db.Column(db.String(64), unique=True, nullable=False)
    display_name = db.Column(db.String(100), nullable=False)
    email = db.Column(db.String(120), unique=True, nullable=True)
    avatar_color = db.Column(db.String(20), default='#0E71EB')
    avatar_url = db.Column(db.String(255), nullable=True)
    status = db.Column(db.String(20), default='online')  # online, busy, away, offline
    custom_status = db.Column(db.String(150), default='Focusing on work')
    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    last_seen = db.Column(db.DateTime, default=datetime.utcnow)
    
    messages_sent = db.relationship('Message', foreign_keys='Message.sender_id', backref='sender', lazy='dynamic')
    
    def to_dict(self):
        return {
            'id': self.id,
            'username': self.username,
            'display_name': self.display_name,
            'email': self.email,
            'avatar_color': self.avatar_color,
            'avatar_url': self.avatar_url,
            'status': self.status,
            'custom_status': self.custom_status,
            'last_seen': self.last_seen.isoformat() if self.last_seen else None
        }

class Channel(db.Model):
    __tablename__ = 'channels'
    
    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(64), unique=True, nullable=False)
    topic = db.Column(db.String(255), default='General discussions and updates')
    description = db.Column(db.Text, default='')
    is_private = db.Column(db.Boolean, default=False)
    created_by = db.Column(db.Integer, db.ForeignKey('users.id'), nullable=True)
    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    
    messages = db.relationship('Message', backref='channel', cascade='all, delete-orphan', lazy='dynamic')
    members = db.relationship('ChannelMember', backref='channel', cascade='all, delete-orphan', lazy='dynamic')
    
    def to_dict(self, current_user_id=None):
        member_count = self.members.count()
        return {
            'id': self.id,
            'name': self.name,
            'topic': self.topic,
            'description': self.description,
            'is_private': self.is_private,
            'created_by': self.created_by,
            'created_at': self.created_at.isoformat() if self.created_at else None,
            'member_count': member_count
        }

class ChannelMember(db.Model):
    __tablename__ = 'channel_members'
    
    id = db.Column(db.Integer, primary_key=True)
    channel_id = db.Column(db.Integer, db.ForeignKey('channels.id'), nullable=False)
    user_id = db.Column(db.Integer, db.ForeignKey('users.id'), nullable=False)
    joined_at = db.Column(db.DateTime, default=datetime.utcnow)
    last_read_at = db.Column(db.DateTime, default=datetime.utcnow)
    
    user = db.relationship('User', backref='channel_memberships')

class Message(db.Model):
    __tablename__ = 'messages'
    
    id = db.Column(db.Integer, primary_key=True)
    channel_id = db.Column(db.Integer, db.ForeignKey('channels.id'), nullable=True)
    sender_id = db.Column(db.Integer, db.ForeignKey('users.id'), nullable=False)
    recipient_id = db.Column(db.Integer, db.ForeignKey('users.id'), nullable=True)  # For 1-on-1 direct messages
    
    content = db.Column(db.Text, nullable=False)
    message_type = db.Column(db.String(20), default='text')  # text, file, voice, meeting_invite, system
    file_url = db.Column(db.String(300), nullable=True)
    file_name = db.Column(db.String(255), nullable=True)
    file_size = db.Column(db.Integer, nullable=True)
    
    reply_to_id = db.Column(db.Integer, db.ForeignKey('messages.id'), nullable=True)
    is_pinned = db.Column(db.Boolean, default=False)
    is_deleted = db.Column(db.Boolean, default=False)
    
    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    updated_at = db.Column(db.DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    
    reactions = db.relationship('Reaction', backref='message', cascade='all, delete-orphan', lazy='dynamic')
    reply_to = db.relationship('Message', remote_side=[id], backref='replies')
    
    def to_dict(self):
        # Aggregate reactions by emoji: { '👍': [user_names], '❤️': [user_names] }
        reaction_map = {}
        for r in self.reactions.all():
            if r.emoji not in reaction_map:
                reaction_map[r.emoji] = {'count': 0, 'users': [], 'user_ids': []}
            reaction_map[r.emoji]['count'] += 1
            if r.user:
                reaction_map[r.emoji]['users'].append(r.user.display_name)
                reaction_map[r.emoji]['user_ids'].append(r.user.id)
                
        reply_snippet = None
        if self.reply_to and not self.reply_to.is_deleted:
            sender_name = self.reply_to.sender.display_name if self.reply_to.sender else 'User'
            preview = self.reply_to.content[:60] + ('...' if len(self.reply_to.content) > 60 else '')
            reply_snippet = {
                'id': self.reply_to.id,
                'sender_name': sender_name,
                'content': preview
            }
            
        return {
            'id': self.id,
            'channel_id': self.channel_id,
            'sender_id': self.sender_id,
            'recipient_id': self.recipient_id,
            'sender': self.sender.to_dict() if self.sender else None,
            'content': '[This message was deleted]' if self.is_deleted else self.content,
            'message_type': self.message_type,
            'file_url': self.file_url,
            'file_name': self.file_name,
            'file_size': self.file_size,
            'reply_to': reply_snippet,
            'is_pinned': self.is_pinned,
            'is_deleted': self.is_deleted,
            'reactions': reaction_map,
            'created_at': self.created_at.strftime('%Y-%m-%d %H:%M:%S'),
            'timestamp': self.created_at.strftime('%I:%M %p')
        }

class Reaction(db.Model):
    __tablename__ = 'reactions'
    
    id = db.Column(db.Integer, primary_key=True)
    message_id = db.Column(db.Integer, db.ForeignKey('messages.id'), nullable=False)
    user_id = db.Column(db.Integer, db.ForeignKey('users.id'), nullable=False)
    emoji = db.Column(db.String(16), nullable=False)
    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    
    user = db.relationship('User')

class Meeting(db.Model):
    __tablename__ = 'meetings'
    
    id = db.Column(db.Integer, primary_key=True)
    meeting_code = db.Column(db.String(32), unique=True, nullable=False)
    title = db.Column(db.String(120), nullable=False, default='Carryo Zoom Meeting')
    host_id = db.Column(db.Integer, db.ForeignKey('users.id'), nullable=False)
    channel_id = db.Column(db.Integer, db.ForeignKey('channels.id'), nullable=True)
    passcode = db.Column(db.String(32), default='123456')
    is_active = db.Column(db.Boolean, default=True)
    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    ended_at = db.Column(db.DateTime, nullable=True)
    
    host = db.relationship('User', foreign_keys=[host_id])
    notes = db.relationship('MeetingNote', backref='meeting', cascade='all, delete-orphan', lazy='dynamic')
    
    def to_dict(self):
        return {
            'id': self.id,
            'meeting_code': self.meeting_code,
            'title': self.title,
            'host_id': self.host_id,
            'host_name': self.host.display_name if self.host else 'Host',
            'channel_id': self.channel_id,
            'passcode': self.passcode,
            'is_active': self.is_active,
            'created_at': self.created_at.isoformat() if self.created_at else None,
            'ended_at': self.ended_at.isoformat() if self.ended_at else None
        }

class MeetingNote(db.Model):
    __tablename__ = 'meeting_notes'
    
    id = db.Column(db.Integer, primary_key=True)
    meeting_id = db.Column(db.Integer, db.ForeignKey('meetings.id'), nullable=True)
    channel_id = db.Column(db.Integer, db.ForeignKey('channels.id'), nullable=True)
    title = db.Column(db.String(200), default='Meeting Minutes & Action Items')
    content = db.Column(db.Text, default='')
    action_items_json = db.Column(db.Text, default='[]')
    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    updated_at = db.Column(db.DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    
    def to_dict(self):
        try:
            items = json.loads(self.action_items_json) if self.action_items_json else []
        except Exception:
            items = []
        return {
            'id': self.id,
            'meeting_id': self.meeting_id,
            'channel_id': self.channel_id,
            'title': self.title,
            'content': self.content,
            'action_items': items,
            'created_at': self.created_at.strftime('%Y-%m-%d %H:%M'),
            'updated_at': self.updated_at.strftime('%Y-%m-%d %H:%M')
        }

def seed_initial_data():
    """Seed initial users, channels, and welcome messages if db is empty"""
    if User.query.count() > 0:
        return
        
    # Create default team members
    users = [
        User(username='thilak', display_name='Thilak', email='thilak@carryo.com', avatar_color='#D83B01', status='online', custom_status='🚀 Building Carryo Zoom'),
        User(username='sujin', display_name='Sujin', email='sujin@carryo.com', avatar_color='#0078D4', status='online', custom_status='💬 Chatting in Carryo'),
        User(username='moni', display_name='Moni', email='moni@carryo.com', avatar_color='#881798', status='online', custom_status='✨ Ready to collaborate'),
    ]
    db.session.add_all(users)
    db.session.commit()
    
    # Create default channels
    channels = [
        Channel(name='general', topic='🌐 Main organization hub for team updates and company news', created_by=users[0].id),
        Channel(name='dev-squad', topic='💻 Engineering discussions, code reviews, and architecture decisions', created_by=users[0].id),
        Channel(name='design-sync', topic='🎨 Product design, mockups, design systems and UX feedback', created_by=users[0].id),
        Channel(name='watercooler', topic='☕ Casual banter, memes, weekend plans and coffee breaks', created_by=users[0].id),
    ]
    db.session.add_all(channels)
    db.session.commit()
    
    # Add members to channels
    for ch in channels:
        for u in users:
            db.session.add(ChannelMember(channel_id=ch.id, user_id=u.id))
            
    # Add initial welcome messages
    welcome_msgs = [
        Message(
            channel_id=channels[0].id,
            sender_id=users[0].id,
            content="👋 Welcome to **Carryo Zoom Chat**! A modern, Python-powered collaboration hub with instant meetings, team channels, whiteboard, and voice notes.",
            message_type='text'
        )
    ]
    db.session.add_all(welcome_msgs)
    
    # Create sample meeting note
    note = MeetingNote(
        title="Welcome to Carryo Meet",
        content="### Key Objectives\n1. Launch Carryo Zoom Chat with real-time messaging.\n2. Ensure WebRTC video and screen share works seamlessly.\n3. Integrate interactive Whiteboard and Voice Note recording.",
        action_items_json=json.dumps([
            {"text": "Deploy Flask-SocketIO real-time chat service", "done": True},
            {"text": "Test WebRTC camera, audio & screen sharing", "done": True},
            {"text": "Verify interactive whiteboard synchronization", "done": True}
        ])
    )
    db.session.add(note)
    db.session.commit()
