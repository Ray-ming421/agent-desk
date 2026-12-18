import Cocoa
import ApplicationServices
func fail(_ msg:String)->Never{FileHandle.standardError.write(Data(msg.utf8));exit(1)}
func attr(_ el:AXUIElement,_ key:String)->AnyObject?{var v:CFTypeRef?;return AXUIElementCopyAttributeValue(el,key as CFString,&v) == .success ? v : nil}
func walk(_ root:AXUIElement,_ visit:(AXUIElement)->Void){
 var queue=[root],n=0
 while let el=queue.popLast(),n<16000{n+=1;visit(el);queue.append(contentsOf:(attr(el,"AXChildren") as? [AXUIElement] ?? []).reversed())}
}
guard AXIsProcessTrusted(),let app=NSWorkspace.shared.runningApplications.first(where:{["trae","trae cn","trae cn 2"].contains(($0.localizedName ?? "").lowercased()) && $0.activationPolicy == .regular}) else{fail("请打开 TRAE 并授权辅助功能")}
let root=AXUIElementCreateApplication(app.processIdentifier)
AXUIElementSetAttributeValue(root,"AXManualAccessibility" as CFString,kCFBooleanTrue)
guard let w=attr(root,"AXFocusedWindow") else{fail("TRAE 没有聊天窗口")}
let window=w as! AXUIElement
var inputs=[AXUIElement]()
walk(window){if (attr($0,"AXDOMClassList") as? [String])?.contains("chat-input-v2-input-box-editable")==true{inputs.append($0)}}
func center(_ el:AXUIElement)->CGPoint?{
 guard let pos=attr(el,"AXPosition"),let size=attr(el,"AXSize") else{return nil}
 var p=CGPoint.zero,s=CGSize.zero
 AXValueGetValue(pos as! AXValue,.cgPoint,&p);AXValueGetValue(size as! AXValue,.cgSize,&s)
 guard s.width>10,s.height>5 else{return nil}
 return CGPoint(x:p.x+s.width/2,y:p.y+s.height/2)
}
func hit(_ el:AXUIElement)->Bool{
 guard let p=center(el) else{return false}
 var target:AXUIElement?
 AXUIElementCopyElementAtPosition(root,Float(p.x),Float(p.y),&target)
 for _ in 0..<6{guard let t=target else{return false};if CFEqual(t,el){return true};guard let v=attr(t,"AXParent") else{return false};target=(v as! AXUIElement)}
 return false
}
guard let input=inputs.first(where:hit) else{fail("请打开 TRAE 聊天面板")}
if CommandLine.arguments.contains("--probe"){print("ready");exit(0)}
let job=try JSONDecoder().decode([String:String].self,from:FileHandle.standardInput.readDataToEndOfFile())
guard let prompt=job["prompt"],let begin=job["begin"],let end=job["end"] else{fail("无效任务")}
guard (attr(input,"AXValue") as? String ?? "").trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else{fail("TRAE 输入框有未发送的草稿")}
let previous=NSWorkspace.shared.frontmostApplication
app.activate(options:[])
AXUIElementSetAttributeValue(input,"AXFocused" as CFString,kCFBooleanTrue)
func focused()->Bool{guard let el=attr(root,"AXFocusedUIElement") else{return false};return CFEqual(el,input)}
func key(_ code:CGKeyCode,_ flags:CGEventFlags=[]){
 for down in [true,false]{let e=CGEvent(keyboardEventSource:nil,virtualKey:code,keyDown:down);e?.flags=flags;e?.postToPid(app.processIdentifier)}
}
Thread.sleep(forTimeInterval:0.2)
if !focused(),hit(input),let point=center(input){
 for kind:CGEventType in [.leftMouseDown,.leftMouseUp]{CGEvent(mouseEventSource:nil,mouseType:kind,mouseCursorPosition:point,mouseButton:.left)?.postToPid(app.processIdentifier)}
 Thread.sleep(forTimeInterval:0.25)
}
guard focused() else{fail("无法聚焦 TRAE 输入框")}
let pb=NSPasteboard.general
let backup=(pb.pasteboardItems ?? []).map{ item in item.types.compactMap{type in item.data(forType:type).map{(type,$0)}}}
pb.clearContents();pb.setString(prompt,forType:.string)
let change=pb.changeCount
key(9,.maskCommand)
func inserted()->Bool{(attr(input,"AXValue") as? String)?.contains(String(prompt.suffix(36)))==true}
for _ in 0..<45{if inserted(){break};Thread.sleep(forTimeInterval:0.1)}
if change==pb.changeCount{pb.clearContents();pb.writeObjects(backup.map{entries in let item=NSPasteboardItem();for (t,d) in entries{item.setData(d,forType:t)};return item})}
guard focused(),inserted() else{fail("未确认任务写入，已停止发送")}
key(36)
Thread.sleep(forTimeInterval:0.5)
if NSWorkspace.shared.frontmostApplication?.processIdentifier==app.processIdentifier{previous?.activate(options:[])}
while true{
 var lines=[String]()
 walk(window){if attr($0,"AXRole") as? String=="AXStaticText",let s=attr($0,"AXValue") as? String{lines.append(s)}}
 let text=lines.joined(separator:"\n")
 if let a=text.range(of:begin),let b=text.range(of:end,range:a.upperBound..<text.endIndex){
 let reply=text[a.upperBound..<b.lowerBound].trimmingCharacters(in:.whitespacesAndNewlines)
 if !reply.isEmpty{print(reply);exit(0)}
 }
 Thread.sleep(forTimeInterval:1)
}
