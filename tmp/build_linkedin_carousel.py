from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor, Color
from reportlab.pdfbase.pdfmetrics import stringWidth
from pathlib import Path

OUT=Path(r'E:\grapes\catalog-to-reels\marketing\linkedin'); OUT.mkdir(parents=True,exist_ok=True)
W,H=864,1080
BG=HexColor('#10151D'); P=HexColor('#1A2330'); WHITE=HexColor('#F4F4EF'); M=HexColor('#AAB5C2'); L=HexColor('#C8F169'); R=HexColor('#FF6B8B'); B=HexColor('#78C8FF')
c=canvas.Canvas(str(OUT/'catalog-to-reels-linkedin-carousel.pdf'),pagesize=(W,H),pageCompression=1)
c.setTitle('Catalog to Reels | LinkedIn carousel'); c.setAuthor('Catalog to Reels project')
def base(n,tag):
 c.setFillColor(BG); c.rect(0,0,W,H,fill=1,stroke=0); c.setFillColor(L); c.circle(58,H-61,6,fill=1,stroke=0)
 c.setFillColor(M); c.setFont('Helvetica-Bold',11); c.drawString(74,H-65,'CATALOG TO REELS'); c.setFont('Helvetica',10); c.drawRightString(W-52,H-65,tag.upper()); c.setStrokeColor(Color(1,1,1,alpha=.1)); c.line(52,48,W-52,48); c.setFont('Helvetica',9); c.drawString(52,29,'MULTI-AGENT PRODUCT VIDEO PIPELINE'); c.drawRightString(W-52,29,f'{n} / 5')
def text(s,x,y,width,size=14,leading=21,color=M,font='Helvetica'):
 c.setFillColor(color); c.setFont(font,size); line=''
 for word in s.split():
  test=(line+' '+word).strip()
  if line and stringWidth(test,font,size)>width: c.drawString(x,y,line); y-=leading; line=word
  else: line=test
 if line: c.drawString(x,y,line); y-=leading
 return y
def heading(k,s):
 c.setFillColor(L); c.setFont('Helvetica-Bold',11); c.drawString(54,H-145,k.upper()); c.setFillColor(WHITE); c.setFont('Helvetica-Bold',34); c.drawString(54,H-198,s)
def card(x,y,w,h,k,s,col=L):
 c.setFillColor(P); c.roundRect(x,y,w,h,16,fill=1,stroke=0); c.setFillColor(col); c.roundRect(x,y+h-6,w,6,3,fill=1,stroke=0); c.setFont('Helvetica-Bold',11); c.drawString(x+18,y+h-31,k.upper()); text(s,x+18,y+h-58,w-36,13,19,WHITE)
def pill(x,y,w,s,col):
 c.setFillColor(Color(col.red,col.green,col.blue,alpha=.13)); c.roundRect(x,y,w,30,15,fill=1,stroke=0); c.setFillColor(col); c.setFont('Helvetica-Bold',10); c.drawCentredString(x+w/2,y+10,s)
def arrow(x,y,yy):
 c.setStrokeColor(M); c.line(x,y,x,yy); c.setFillColor(M); p=c.beginPath(); p.moveTo(x,yy); p.lineTo(x-4,yy+8); p.lineTo(x+4,yy+8); p.close(); c.drawPath(p,fill=1,stroke=0)

# 1: Project hook
base(1,'THE IDEA'); c.setFillColor(Color(.78,.95,.41,alpha=.09)); c.circle(705,755,145,fill=1,stroke=0); c.setFillColor(R); c.circle(705,755,55,fill=1,stroke=0); c.setFillColor(BG); c.roundRect(675,692,60,120,12,fill=1,stroke=0); c.setFillColor(WHITE); c.roundRect(681,701,48,102,7,fill=1,stroke=0); c.setFillColor(L); c.roundRect(688,735,34,28,5,fill=1,stroke=0)
c.setFillColor(WHITE); c.setFont('Helvetica-Bold',44); c.drawString(54,770,'Catalog in.'); c.drawString(54,710,'Reels out.'); c.setFillColor(L); c.roundRect(54,657,118,5,2,fill=1,stroke=0); text('A multi-agent pipeline that turns product data and photos into short vertical video ads.',54,620,520,19,29,M); pill(54,500,132,'PLAN',L); pill(202,500,132,'GENERATE',R); pill(350,500,132,'REVIEW',B); card(54,210,756,205,'THE PROJECT','Catalog to Reels Autopilot: product selection, shot planning, visual generation, voice, captions, review and final assembly.',L); c.showPage()
# 2: high-level agent collaboration
base(2,'AGENT COLLABORATION'); heading('01 / AGENTS','A team works together')
roles=[('UNDERSTAND','Agents consider the product and what makes it appealing.',L),('CREATE','They shape a short story and bring the reel to life.',R),('REFINE','They review the result and improve it when needed.',B)]
y=H-330
for i,(a,b,col) in enumerate(roles):
 card(54,y-122,756,104,a,b,col)
 if i<2: arrow(432,y-134,y-160)
 y-=205
c.setFillColor(M); c.setFont('Helvetica',12); c.drawCentredString(W/2,110,'Different agent perspectives come together in one creative workflow.'); c.showPage()
# 3: creative workflow
base(3,'THE CREATIVE FLOW'); heading('02 / CREATION','From idea to finished reel')
steps=[('1','Product story','Start with the product and the message to share.'),('2','Visuals','Create visuals that bring the idea to life.'),('3','Voice','Give the story a voice and a natural pace.'),('4','Captions','Make the message easy to follow.'),('5','Bring it together','Combine the pieces into one short vertical reel.')]
y=H-260
for n,h,b in steps:
 c.setFillColor(P); c.circle(82,y-5,22,fill=1,stroke=0); c.setFillColor(L); c.setFont('Helvetica-Bold',13); c.drawCentredString(82,y-10,n); c.setFillColor(WHITE); c.setFont('Helvetica-Bold',16); c.drawString(123,y+3,h); text(b,123,y-23,650,12,18,M)
 if n!='5': arrow(82,y-31,y-67)
 y-=143
card(54,105,756,118,'ONE COHESIVE REEL','Visuals, voice and captions come together as a single short video.',R); c.showPage()
# 4: resilience, without implementation specifics
base(4,'BUILT FOR THE UNEXPECTED'); heading('03 / RESILIENCE','Keep the workflow moving')
card(54,610,360,180,'RETRIES','When a step runs into a temporary issue, the workflow can try again.',L); card(450,610,360,180,'TIMEOUTS','Time limits help prevent a stalled step from holding up the process.',B); card(54,365,360,180,'SAVED PROGRESS','Completed work can be picked up again if the process is interrupted.',R); card(450,365,360,180,'HUMAN REVIEW','People can review the result and guide what should be improved.',L)
c.setStrokeColor(M); c.line(414,700,450,700); arrow(235,610,548); arrow(630,610,548); text('Automation handles repeatable work, while people stay part of the creative loop.',54,300,740,15,24,M); c.showPage()
# 5: human-centered takeaway and link
base(5,'BUILT WITH CARE'); heading('04 / THE APPROACH','Automation with a human touch')
card(54,600,756,195,'THE GOAL','Make it easier to go from a product idea to a polished short-form video.',L); card(54,355,756,185,'THE LOOP','Agents help create and refine. People stay in control of the final review and creative direction.',R)
c.setFillColor(WHITE); c.setFont('Helvetica-Bold',20); c.drawString(54,280,'Curious about the project?'); c.setFillColor(B); c.setFont('Helvetica-Bold',14); c.drawString(54,245,'github.com/SantoshKumarRavi/Multi-Agent-For-Ads-Creation'); pill(54,140,104,'#AI',L); pill(174,140,145,'#MultiAgent',R); pill(335,140,128,'#VideoCreation',B); c.showPage(); c.save()

